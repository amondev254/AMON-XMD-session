const { 
    amonId, 
    removeFile, 
    sendConnectedMessage 
} = require('../amon');
const { SESSION_PREFIX, GC_JID, BOT_REPO, WA_CHANNEL, HOST_LINK, MSG_FOOTER } = require('../config');
const express = require('express');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
let router = express.Router();
const pino = require("pino");
const {
    default: amonConnect,
    useMultiFileAuthState,
    delay,
    makeCacheableSignalKeyStore,
    jidNormalizedUser,
    Browsers
} = require("@whiskeysockets/baileys");

const sessionDir = process.env.VERCEL
    ? path.join("/tmp", "session")
    : path.join(__dirname, "session");
const WA_WEB_VERSION = [2, 3000, 1056653580];

// Cleanup stale session dirs older than 10 minutes on startup
try {
    if (fs.existsSync(sessionDir)) {
        const cutoff = Date.now() - 10 * 60 * 1000;
        for (const entry of fs.readdirSync(sessionDir)) {
            try {
                const p = path.join(sessionDir, entry);
                if (fs.statSync(p).isDirectory() && fs.statSync(p).mtimeMs < cutoff) {
                    fs.rmSync(p, { recursive: true, force: true });
                }
            } catch (_) {}
        }
    }
} catch (_) {}

router.get('/', async (req, res) => {
    const id = amonId();
    let num = String(req.query.number || '')
        .replace(/[\s\-().+]/g, '')
        .replace(/[^0-9]/g, '')
        .replace(/^00/, '');
    
    let responseSent = false;
    let sessionCleanedUp = false;
    let pairingDone = false;
    let pairingRequested = false;
    let lastCredsSave = Promise.resolve();
    let sessionHandled = false;
    let reconnects = 0;
    const MAX_RECONNECTS = 5;

    if (!/^\d{6,15}$/.test(num) || num.startsWith('0')) {
        return res.status(400).json({
            code: 'Invalid WhatsApp number. Use the country code and digits only, for example 254712345678.'
        });
    }

    async function cleanUpSession() {
        if (!sessionCleanedUp) {
            sessionCleanedUp = true;
            try { await removeFile(path.join(sessionDir, id)); } catch (_) {}
        }
    }

    async function AMON_PAIR_CODE() {
        const { state, saveCreds } = await useMultiFileAuthState(path.join(sessionDir, id));

        let Amon;
        try {
            const pinoLogger = pino({ level: "fatal" }).child({ level: "fatal" });
            Amon = amonConnect({
                version: WA_WEB_VERSION,
                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(state.keys, pinoLogger),
                },
                printQRInTerminal: false,
                logger: pinoLogger,
                browser: Browsers.ubuntu("Chrome"),
                syncFullHistory: false,
                generateHighQualityLinkPreview: true,
                shouldIgnoreJid: jid => !!jid?.endsWith('@g.us'),
                getMessage: async () => undefined,
                markOnlineOnConnect: true,
                connectTimeoutMs: 60000,
                keepAliveIntervalMs: 30000,
                defaultQueryTimeoutMs: 60000
            });
        } catch (err) {
            console.error(`[pair:${id}] amonConnect failed:`, err.message);
            if (!responseSent && !res.headersSent) {
                res.status(500).json({ code: "Service is Currently Unavailable" });
                responseSent = true;
            }
            await cleanUpSession();
            return;
        }

        Amon.ev.on('creds.update', () => {
            lastCredsSave = saveCreds().catch((err) => {
                console.error(`[pair:${id}] Credential save failed:`, err.message);
            });
        });

        Amon.ev.on("connection.update", async (s) => {
            const { connection, lastDisconnect, qr } = s;
            const statusCode = lastDisconnect?.error?.output?.statusCode;

            if (qr && !pairingRequested && !Amon.authState.creds.registered) {
                pairingRequested = true;
                try {
                    const code = await Amon.requestPairingCode(num);
                    if (!code) throw new Error('WhatsApp returned an empty pairing code');
                    console.log(`[pair:${id}] Got code: ${code}`);
                    if (!responseSent && !res.headersSent) {
                        res.json({ code: code });
                        responseSent = true;
                    }
                } catch (codeErr) {
                    console.error(`[pair:${id}] requestPairingCode error:`, codeErr.message);
                    if (!responseSent && !res.headersSent) {
                        res.status(502).json({
                            code: "Failed to generate pairing code",
                            message: codeErr.message
                        });
                        responseSent = true;
                    }
                    await cleanUpSession();
                }
            }

            if (connection === "open") {
                pairingDone = true;
                if (sessionHandled) return;
                sessionHandled = true;
                try {
                    const rawId = Amon.user?.id;
                    const ownerJid = rawId ? jidNormalizedUser(rawId) : `${num}@s.whatsapp.net`;

                    await delay(4000);

                    try {
                        await sendConnectedMessage(Amon, ownerJid, { repo: BOT_REPO, channel: WA_CHANNEL, host: HOST_LINK, footer: MSG_FOOTER });
                    } catch (connectionMsgError) {
                        console.error(`[pair:${id}] Connection message failed:`, connectionMsgError.message);
                    }

                    await delay(1500);
                    await saveCreds();
                    await lastCredsSave;

                    let sessionData = null;
                    let attempts = 0;
                    while (attempts < 15 && !sessionData) {
                        try {
                            const credsPath = path.join(sessionDir, id, "creds.json");
                            if (fs.existsSync(credsPath)) {
                                const data = fs.readFileSync(credsPath);
                                if (data && data.length > 100) { sessionData = data; break; }
                            }
                            await delay(8000);
                        } catch (_) { await delay(2000); }
                        attempts++;
                    }

                    if (!sessionData) { await cleanUpSession(); return; }

                    // Single prefix used here
                    const sessionId = SESSION_PREFIX + zlib.gzipSync(sessionData, { level: 9 }).toString('base64');

                    let sessionSent = false, sendAttempts = 0;
                    while (sendAttempts < 5 && !sessionSent) {
                        try {
                            await Amon.sendMessage(ownerJid, { text: sessionId });
                            sessionSent = true;
                            console.log(`[pair:${id}] Session sent successfully`);
                        } catch (sendError) {
                            console.error(`[pair:${id}] Send attempt ${sendAttempts + 1} failed:`, sendError.message);
                            sendAttempts++;
                            if (sendAttempts < 5) await delay(3000);
                        }
                    }

                    try { await Amon.groupAcceptInvite(GC_JID); } catch (groupError) {
                        console.error(`[pair:${id}] Group join skipped:`, groupError.message);
                    }

                    await delay(3000);
                    try { await Amon.ws.close(); } catch (_) {}
                } catch (sessionError) {
                    console.error(`[pair:${id}] Session processing error:`, sessionError.message);
                } finally {
                    await cleanUpSession();
                }

            } else if (connection === "close") {
                const registered = !!Amon.authState.creds.registered;
                const loggedOut = statusCode === 401;
                if (!sessionHandled && !loggedOut && (statusCode === 515 || registered) && reconnects < MAX_RECONNECTS) {
                    reconnects++;
                    await lastCredsSave;
                    console.log(`[pair:${id}] Closed (${statusCode || 'unknown'}) after pairing; reconnect ${reconnects}/${MAX_RECONNECTS}.`);
                    await delay(1000);
                    return AMON_PAIR_CODE();
                }
                if (sessionHandled) return;
                if (!pairingDone) {
                    console.warn(`[pair:${id}] Pairing socket closed (${statusCode || 'unknown'}); request a fresh code.`);
                }
                await cleanUpSession();
            }
        });

        if (Amon.authState.creds.registered) {
            console.log(`[pair:${id}] Creds already registered — awaiting reconnect/open`);
        }
    }

    try {
        await AMON_PAIR_CODE();
    } catch (finalError) {
        console.error(`[pair:${id}] Final error:`, finalError.message);
        await cleanUpSession();
        if (!responseSent && !res.headersSent) {
            res.status(500).json({ code: "Service Error" });
        }
    }
});

module.exports = router;