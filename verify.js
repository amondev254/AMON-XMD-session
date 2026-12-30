const crypto = require("crypto");

const COOKIE_NAME = "amon_verified";
const OWNER = "amondev254";
const REPO = "AMON-XMD";
// Optional env: VERIFY_SECRET (cookie signing), GITHUB_TOKEN (higher GitHub limits).
const SECRET = process.env.VERIFY_SECRET || "amon-xmd-fork-verify-v1";
const GH_API = process.env.GITHUB_API_BASE || "https://api.github.com";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function sign(value) {
    return crypto.createHmac("sha256", SECRET).update(value).digest("base64url");
}

function makeToken(username) {
    const payload = Buffer.from(JSON.stringify({ u: username, t: Date.now() })).toString("base64url");
    return payload + "." + sign(payload);
}

function readToken(token) {
    if (!token || typeof token !== "string" || !token.includes(".")) return null;
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const payload = parts[0];
    const sig = Buffer.from(parts[1]);
    const expected = Buffer.from(sign(payload));
    if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected)) return null;
    try {
        const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        if (!data.u || !data.t) return null;
        if (Date.now() - data.t > MAX_AGE_MS) return null;
        return data.u;
    } catch (e) {
        return null;
    }
}

function parseCookies(header) {
    const out = {};
    String(header || "").split(";").forEach((part) => {
        const i = part.indexOf("=");
        if (i < 1) return;
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    });
    return out;
}

function currentUser(req) {
    const cookies = parseCookies(req.headers.cookie || "");
    return readToken(cookies[COOKIE_NAME]);
}

function setCookie(req, res, username) {
    const proto = String(req.headers["x-forwarded-proto"] || "").toLowerCase();
    const secure = req.secure || proto.includes("https");
    const cookie = `${COOKIE_NAME}=${makeToken(username)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(MAX_AGE_MS / 1000)}${secure ? "; Secure" : ""}`;
    res.setHeader("Set-Cookie", cookie);
}

function clearCookie(res) {
    res.setHeader("Set-Cookie", `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function isApiRequest(req) {
    const url = req.originalUrl || req.url || "";
    const u = url.split("?")[0];
    if (u === "/code" || u.startsWith("/code/")) return true;
    if (u === "/qr/session" || u.startsWith("/qr/session/")) return true;
    return false;
}

function requireFork(req, res, next) {
    const user = currentUser(req);
    if (user) {
        req.verifiedUser = user;
        return next();
    }
    if (isApiRequest(req)) {
        return res.status(401).json({
            code: "",
            error: "fork_verification_required",
            message: "Fork AMON-XMD and verify your fork first. Open /verify.",
        });
    }
    const nextPath = encodeURIComponent(req.originalUrl || "/");
    return res.redirect(`/verify?next=${nextPath}`);
}

async function checkFork(username) {
    const name = String(username || "").trim().replace(/^@/, "");
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(name)) {
        return { ok: false, reason: "invalid" };
    }
    const headers = {
        Accept: "application/vnd.github+json",
        "User-Agent": "AMON-XMD-Session",
        "X-GitHub-Api-Version": "2022-11-28",
    };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    try {
        const r = await fetch(`${GH_API}/repos/${encodeURIComponent(name)}/${REPO}`, { headers });
        if (r.status === 404) return { ok: false, reason: "not_found" };
        if (!r.ok) return { ok: false, reason: "github_error" };
        const data = await r.json();
        const owner = data.parent || data.source || null;
        const parentName = owner && owner.full_name ? String(owner.full_name).toLowerCase() : "";
        if (!data.fork || parentName !== `${OWNER}/${REPO}`.toLowerCase()) {
            return { ok: false, reason: "not_fork" };
        }
        const login = data.owner && data.owner.login ? data.owner.login : name;
        return { ok: true, username: login };
    } catch (e) {
        return { ok: false, reason: "github_error" };
    }
}

function verifyMessage(reason) {
    switch (reason) {
        case "invalid":
            return "Enter a valid GitHub username.";
        case "not_found":
            return `We could not find ${REPO} on that account. Fork AMON-XMD first.`;
        case "not_fork":
            return "That repo is not a fork of amondev254/AMON-XMD. Fork the original repo, then verify again.";
        case "github_error":
            return "GitHub did not answer. Try again in a moment.";
        default:
            return "Verification failed. Try again.";
    }
}

module.exports = {
    COOKIE_NAME,
    OWNER,
    REPO,
    currentUser,
    setCookie,
    clearCookie,
    requireFork,
    checkFork,
    verifyMessage,
};
