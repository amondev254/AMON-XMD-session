const path = require('path');

require('dotenv').config({
  path: path.join(__dirname, '.env'),
  quiet: true,
  override: false,
});

module.exports = {
    PORT: process.env.PORT || 50900,
    SESSION_PREFIX: "AMON-XMD~",
    GC_JID: process.env.GC_JID || "120363412764664611@g.us",
    DATABASE_URL: process.env.DATABASE_URL || "",
    BOT_REPO: process.env.BOT_REPO || "https://github.com/amondev254/AMON-XMD",
    WA_CHANNEL: process.env.WA_CHANNEL || "https://whatsapp.com/channel/0029VbDyZnG7NoZzRQbTHY0z",
    HOST_LINK: process.env.HOST_LINK || "",
    MSG_FOOTER: process.env.MSG_FOOTER || "> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴀᴍᴏɴ*",
    GC_INVITE: process.env.GC_INVITE || "https://chat.whatsapp.com/G9iOcNV0Y4pIk8W14NOUm4",
    CHANNEL_JID: process.env.CHANNEL_JID || "120363412640750582@newsletter",
};
