const express = require("express");
const path = require("path");
const bodyParser = require("body-parser");
const config = require("./config");
const { PORT } = config;
const { qrRoute, pairRoute } = require("./routes");
const { init, isConfigured, getSession } = require("./amon/sessionStore");
const {
    requireFork,
    currentUser,
    setCookie,
    clearCookie,
    checkFork,
    verifyMessage,
} = require("./verify");
const app = express();
app.set("json spaces", 2);

require("events").EventEmitter.defaultMaxListeners = 2000;

app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use((req, res, next) => {
    if ((req.path === "/pair.html" || req.path === "/qr.html") && !currentUser(req)) {
        const target = req.path === "/pair.html" ? "/pair" : "/qr";
        return res.redirect(`/verify?next=${encodeURIComponent(target)}`);
    }
    next();
});
app.use(express.static(path.join(__dirname, "public")));

// ---- Fork verification gate ----
app.get("/verify", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "verify.html"), { dotfiles: "allow" }, (err) => {
        if (err) res.status(500).send("Error serving page: " + err.message);
    });
});

app.get("/api/verify/me", (req, res) => {
    const username = currentUser(req);
    res.json({ verified: Boolean(username), username: username || null });
});

app.get("/api/verify", async (req, res) => {
    const result = await checkFork(req.query.username);
    if (!result.ok) {
        return res.status(403).json({
            ok: false,
            error: result.reason,
            message: verifyMessage(result.reason),
        });
    }
    setCookie(req, res, result.username);
    res.json({ ok: true, username: result.username });
});

app.get("/api/unverify", (req, res) => {
    clearCookie(res);
    res.json({ ok: true });
});

// ---- Pages ----
app.get("/pair", requireFork, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "pair.html"), { dotfiles: "allow" }, (err) => {
        if (err) res.status(500).send("Error serving page: " + err.message);
    });
});

app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"), { dotfiles: "allow" }, (err) => {
        if (err) res.status(500).send("Error serving page: " + err.message);
    });
});

app.get("/qr", requireFork, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "qr.html"), { dotfiles: "allow" }, (err) => {
        if (err) res.status(500).send("Error serving page: " + err.message);
    });
});
app.use("/qr", requireFork, qrRoute);
app.use("/code", requireFork, pairRoute);

app.get("/session/:id", requireFork, async (req, res) => {
    if (!isConfigured()) {
        return res.status(503).send("No database configured on this server.");
    }
    try {
        const session = await getSession(req.params.id);
        if (!session) {
            return res.status(404).send("Session not found.");
        }
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.send(session);
    } catch (e) {
        res.status(500).send("Error retrieving session.");
    }
});

app.get("/health", (req, res) => {
    res.json({
        status: 200,
        success: true,
        service: "AMON-XMD Session",
        storage: isConfigured() ? "database" : "inline-zlib",
        timestamp: new Date().toISOString(),
    });
});

init(config);

if (!process.env.VERCEL) {
    app.listen(PORT, () => {
        console.log(
            `\nAMON-XMD Session Server Running on http://localhost:${PORT}`,
        );
    });
}

module.exports = app;
