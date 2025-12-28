const TelegramBot = require("node-telegram-bot-api");
const axios = require("axios");
const fs = require("fs");
const path = require("path");
const express = require("express");
const app = express();

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error("TELEGRAM_BOT_TOKEN required in env");
  process.exit(1);
}
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

const BRAND_NAME = "PikaShort";
const DEVELOPER = "@jit362";
const ADMIN_PASSWORD = "afiya1310";
const ALLOWED_ADMIN_ID = "5407175688";
const API_DOMAIN = "upload.mycodingtools.in";

const SRC_DIR = "./src";
const DB_PATH = path.join(SRC_DIR, "database.json");
const BACKUP_DIR = path.join(SRC_DIR, "backups");

if (!fs.existsSync(SRC_DIR)) fs.mkdirSync(SRC_DIR, { recursive: true });
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

const PORT = process.env.PORT || 8080;
const BOT_USERNAME = process.env.BOT_USERNAME || "YourBotUsername";

// Database functions
function readDB() {
  try {
    if (!fs.existsSync(DB_PATH)) {
      const init = {
        admins: [String(ALLOWED_ADMIN_ID)],
        tokens: {},
        files: {},
        batches: {},
        users: {},
        verifications: {},
        settings: {
          welcomeMessage: `👋 Welcome to *${BRAND_NAME}*!\n\nSend me any file/video/photo and I'll give you a shareable link!\n\n💡 Developer: ${DEVELOPER}`,
          forceSubChannel: null,
          forceSubMessage: "⚠️ Please join our channel first to use the bot!",
          protectContent: true,
          autoDeleteHours: 24,
          apiKey: null
        }
      };
      fs.writeFileSync(DB_PATH, JSON.stringify(init, null, 2));
      return init;
    }
    const raw = fs.readFileSync(DB_PATH, "utf8");
    const db = JSON.parse(raw);
    db.admins = db.admins || [String(ALLOWED_ADMIN_ID)];
    db.tokens = db.tokens || {};
    db.files = db.files || {};
    db.batches = db.batches || {};
    db.users = db.users || {};
    db.verifications = db.verifications || {};
    db.settings = db.settings || {
      welcomeMessage: `👋 Welcome to *${BRAND_NAME}*!\n\nSend me any file/video/photo and I'll give you a shareable link!\n\n💡 Developer: ${DEVELOPER}`,
      forceSubChannel: null,
      forceSubMessage: "⚠️ Please join our channel first to use the bot!",
      protectContent: true,
      autoDeleteHours: 24,
      apiKey: null
    };
    return db;
  } catch (e) {
    console.error("readDB error:", e);
    return {
      admins: [String(ALLOWED_ADMIN_ID)],
      tokens: {},
      files: {},
      batches: {},
      users: {},
      verifications: {},
      settings: {
        welcomeMessage: `👋 Welcome to *${BRAND_NAME}*!\n\nSend me any file/video/photo and I'll give you a shareable link!\n\n💡 Developer: ${DEVELOPER}`,
        forceSubChannel: null,
        forceSubMessage: "⚠️ Please join our channel first to use the bot!",
        protectContent: true,
        autoDeleteHours: 24,
        apiKey: null
      }
    };
  }
}

function writeDB(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function backupDB() {
  try {
    const db = readDB();
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const fname = path.join(BACKUP_DIR, `database-backup-${stamp}.json`);
    fs.writeFileSync(fname, JSON.stringify(db, null, 2));
    console.log("DB backup:", fname);
  } catch (e) {
    console.error("backup error", e);
  }
}

// Initialize main admin
(function ensureMainAdmin() {
  try {
    const db = readDB();
    const id = String(ALLOWED_ADMIN_ID);
    if (!db.admins.includes(id)) {
      db.admins.push(id);
      writeDB(db);
    }
  } catch (e) {
    console.error("ensureMainAdmin error", e);
  }
})();

// Helper functions
function isAdmin(chatId) {
  const db = readDB();
  return (db.admins || []).includes(String(chatId));
}

function generateRandomId() {
  return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
}

async function shortenUrl(url, apiKey) {
  if (!apiKey) return url;
  try {
    const apiUrl = `https://${API_DOMAIN}/api?api=${encodeURIComponent(apiKey)}&url=${encodeURIComponent(url)}`;
    const res = await axios.get(apiUrl, { timeout: 15000 });
    return res.data && (res.data.shortenedUrl || res.data.short || res.data.url) || url;
  } catch (e) {
    return url;
  }
}

async function checkUserSubscription(userId, channelId) {
  if (!channelId) return true;
  try {
    const member = await bot.getChatMember(channelId, userId);
    return ["creator", "administrator", "member"].includes(member.status);
  } catch (e) {
    return false;
  }
}

function isUserVerified(userId) {
  const db = readDB();
  const verification = db.verifications[String(userId)];
  if (!verification) return false;
  
  const now = Date.now();
  const verifiedAt = verification.timestamp;
  const hoursValid = 24;
  
  return (now - verifiedAt) < (hoursValid * 60 * 60 * 1000);
}

function setUserVerified(userId) {
  const db = readDB();
  db.verifications[String(userId)] = {
    timestamp: Date.now(),
    verified: true
  };
  writeDB(db);
}

// Store file
function storeFile(fileData) {
  const db = readDB();
  const fileId = generateRandomId();
  db.files[fileId] = {
    ...fileData,
    createdAt: Date.now(),
    accessCount: 0
  };
  writeDB(db);
  return fileId;
}

// Store batch (multiple files)
function storeBatch(filesData) {
  const db = readDB();
  const batchId = generateRandomId();
  const fileIds = filesData.map(f => storeFile(f));
  db.batches[batchId] = {
    fileIds,
    createdAt: Date.now(),
    accessCount: 0
  };
  writeDB(db);
  return batchId;
}

// Get file
function getFile(fileId) {
  const db = readDB();
  return db.files[fileId] || null;
}

// Get batch
function getBatch(batchId) {
  const db = readDB();
  const batch = db.batches[batchId];
  if (!batch) return null;
  
  const files = batch.fileIds.map(fid => db.files[fid]).filter(f => f);
  return { ...batch, files };
}

// Delete expired files
function deleteExpiredFiles() {
  const db = readDB();
  const settings = db.settings || {};
  const autoDeleteHours = settings.autoDeleteHours || 24;
  const now = Date.now();
  const expiryTime = autoDeleteHours * 60 * 60 * 1000;
  
  // Delete expired files
  Object.keys(db.files).forEach(fileId => {
    const file = db.files[fileId];
    if (file && (now - file.createdAt) > expiryTime) {
      delete db.files[fileId];
      console.log(`Deleted expired file: ${fileId}`);
    }
  });
  
  // Delete expired batches
  Object.keys(db.batches).forEach(batchId => {
    const batch = db.batches[batchId];
    if (batch && (now - batch.createdAt) > expiryTime) {
      delete db.batches[batchId];
      console.log(`Deleted expired batch: ${batchId}`);
    }
  });
  
  writeDB(db);
}

// Auto delete check every hour
setInterval(deleteExpiredFiles, 60 * 60 * 1000);

// Auto backup every 6 hours
setInterval(backupDB, 6 * 60 * 60 * 1000);

// Express routes
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/", (req, res) => {
  res.send(`${BRAND_NAME} Bot is running! Developer: ${DEVELOPER}`);
});

// File access route
app.get("/f/:fileId", async (req, res) => {
  const fileId = req.params.fileId;
  const userId = req.query.user;
  
  if (!userId) {
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>${BRAND_NAME}</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#60a5fa}
          .btn{background:#3b82f6;color:#fff;padding:12px 30px;border:none;border-radius:8px;text-decoration:none;display:inline-block;margin-top:20px}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>⚠️ Invalid Access</h1>
          <p>Please access this link through the bot.</p>
          <a href="https://t.me/${BOT_USERNAME}" class="btn">Open Bot</a>
        </div>
      </body>
      </html>
    `);
  }
  
  // Check if user is verified
  if (!isUserVerified(userId)) {
    const db = readDB();
    const verifyUrl = `${req.protocol}://${req.get('host')}/verify?file=${fileId}&user=${userId}`;
    const apiKey = db.settings.apiKey;
    const shortUrl = apiKey ? await shortenUrl(verifyUrl, apiKey) : verifyUrl;
    
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Verification Required</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#f59e0b}
          .btn{background:#3b82f6;color:#fff;padding:12px 30px;border:none;border-radius:8px;text-decoration:none;display:inline-block;margin-top:20px}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>🔐 Verification Required</h1>
          <p>You need to verify once to access files for 24 hours.</p>
          <a href="${shortUrl}" class="btn">Verify Now</a>
        </div>
      </body>
      </html>
    `);
  }
  
  // User is verified, redirect to Telegram
  const file = getFile(fileId);
  if (!file) {
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>File Not Found</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#ef4444}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>❌ File Not Found</h1>
          <p>This file may have been deleted or expired.</p>
        </div>
      </body>
      </html>
    `);
  }
  
  // Update access count
  const db = readDB();
  db.files[fileId].accessCount = (db.files[fileId].accessCount || 0) + 1;
  writeDB(db);
  
  // Send file through bot
  try {
    const opts = { protect_content: db.settings.protectContent || false };
    
    if (file.type === 'photo') {
      await bot.sendPhoto(userId, file.fileId, { ...opts, caption: file.caption || '' });
    } else if (file.type === 'video') {
      await bot.sendVideo(userId, file.fileId, { ...opts, caption: file.caption || '' });
    } else if (file.type === 'document') {
      await bot.sendDocument(userId, file.fileId, { ...opts, caption: file.caption || '' });
    } else if (file.type === 'audio') {
      await bot.sendAudio(userId, file.fileId, { ...opts, caption: file.caption || '' });
    }
    
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>File Sent</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#10b981}
          .btn{background:#3b82f6;color:#fff;padding:12px 30px;border:none;border-radius:8px;text-decoration:none;display:inline-block;margin-top:20px}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>✅ File Sent!</h1>
          <p>Check your Telegram bot for the file.</p>
          <a href="https://t.me/${BOT_USERNAME}" class="btn">Open Bot</a>
        </div>
      </body>
      </html>
    `);
  } catch (e) {
    console.error("Error sending file:", e);
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Error</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#ef4444}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>❌ Error</h1>
          <p>Failed to send file. Please try again.</p>
        </div>
      </body>
      </html>
    `);
  }
});

// Batch access route
app.get("/b/:batchId", async (req, res) => {
  const batchId = req.params.batchId;
  const userId = req.query.user;
  
  if (!userId) {
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>${BRAND_NAME}</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#60a5fa}
          .btn{background:#3b82f6;color:#fff;padding:12px 30px;border:none;border-radius:8px;text-decoration:none;display:inline-block;margin-top:20px}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>⚠️ Invalid Access</h1>
          <p>Please access this link through the bot.</p>
          <a href="https://t.me/${BOT_USERNAME}" class="btn">Open Bot</a>
        </div>
      </body>
      </html>
    `);
  }
  
  // Check if user is verified
  if (!isUserVerified(userId)) {
    const db = readDB();
    const verifyUrl = `${req.protocol}://${req.get('host')}/verify?batch=${batchId}&user=${userId}`;
    const apiKey = db.settings.apiKey;
    const shortUrl = apiKey ? await shortenUrl(verifyUrl, apiKey) : verifyUrl;
    
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Verification Required</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#f59e0b}
          .btn{background:#3b82f6;color:#fff;padding:12px 30px;border:none;border-radius:8px;text-decoration:none;display:inline-block;margin-top:20px}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>🔐 Verification Required</h1>
          <p>You need to verify once to access files for 24 hours.</p>
          <a href="${shortUrl}" class="btn">Verify Now</a>
        </div>
      </body>
      </html>
    `);
  }
  
  // User is verified, send all files
  const batch = getBatch(batchId);
  if (!batch || !batch.files.length) {
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Files Not Found</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#ef4444}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>❌ Files Not Found</h1>
          <p>These files may have been deleted or expired.</p>
        </div>
      </body>
      </html>
    `);
  }
  
  // Update access count
  const db = readDB();
  db.batches[batchId].accessCount = (db.batches[batchId].accessCount || 0) + 1;
  writeDB(db);
  
  // Send all files through bot
  try {
    const opts = { protect_content: db.settings.protectContent || false };
    
    for (const file of batch.files) {
      if (file.type === 'photo') {
        await bot.sendPhoto(userId, file.fileId, { ...opts, caption: file.caption || '' });
      } else if (file.type === 'video') {
        await bot.sendVideo(userId, file.fileId, { ...opts, caption: file.caption || '' });
      } else if (file.type === 'document') {
        await bot.sendDocument(userId, file.fileId, { ...opts, caption: file.caption || '' });
      } else if (file.type === 'audio') {
        await bot.sendAudio(userId, file.fileId, { ...opts, caption: file.caption || '' });
      }
      await new Promise(r => setTimeout(r, 500));
    }
    
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Files Sent</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#10b981}
          .btn{background:#3b82f6;color:#fff;padding:12px 30px;border:none;border-radius:8px;text-decoration:none;display:inline-block;margin-top:20px}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>✅ Files Sent!</h1>
          <p>Check your Telegram bot for ${batch.files.length} file(s).</p>
          <a href="https://t.me/${BOT_USERNAME}" class="btn">Open Bot</a>
        </div>
      </body>
      </html>
    `);
  } catch (e) {
    console.error("Error sending batch:", e);
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Error</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#ef4444}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>❌ Error</h1>
          <p>Failed to send files. Please try again.</p>
        </div>
      </body>
      </html>
    `);
  }
});

// Verification route
app.get("/verify", async (req, res) => {
  const userId = req.query.user;
  const fileId = req.query.file;
  const batchId = req.query.batch;
  
  if (!userId) {
    return res.send("Invalid request");
  }
  
  // Set user as verified
  setUserVerified(userId);
  
  // Redirect back to file/batch
  if (fileId) {
    res.redirect(`/f/${fileId}?user=${userId}`);
  } else if (batchId) {
    res.redirect(`/b/${batchId}?user=${userId}`);
  } else {
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Verified</title>
        <style>
          body{font-family:system-ui;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}
          .card{background:#1e293b;padding:30px;border-radius:15px;max-width:400px;text-align:center}
          h1{margin:0 0 20px;color:#10b981}
        </style>
      </head>
      <body>
        <div class="card">
          <h1>✅ Verified!</h1>
          <p>You can now access files for 24 hours.</p>
        </div>
      </body>
      </html>
    `);
  }
});

// Bot commands

// Start command
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  const db = readDB();
  
  // Check force subscription
  if (db.settings.forceSubChannel) {
    const isSubscribed = await checkUserSubscription(chatId, db.settings.forceSubChannel);
    if (!isSubscribed) {
      const keyboard = {
        inline_keyboard: [[
          { text: "Join Channel", url: `https://t.me/${db.settings.forceSubChannel.replace('@', '')}` },
          { text: "✅ Verify", callback_data: "verify_subscription" }
        ]]
      };
      return bot.sendMessage(chatId, db.settings.forceSubMessage, {
        parse_mode: "Markdown",
        reply_markup: keyboard
      });
    }
  }
  
  bot.sendMessage(chatId, db.settings.welcomeMessage, { parse_mode: "Markdown" });
});

// Handle subscription verification
bot.on("callback_query", async (query) => {
  const chatId = query.message.chat.id;
  const db = readDB();
  
  if (query.data === "verify_subscription") {
    if (db.settings.forceSubChannel) {
      const isSubscribed = await checkUserSubscription(chatId, db.settings.forceSubChannel);
      if (isSubscribed) {
        bot.answerCallbackQuery(query.id, { text: "✅ Verified! You can now use the bot." });
        bot.sendMessage(chatId, db.settings.welcomeMessage, { parse_mode: "Markdown" });
      } else {
        bot.answerCallbackQuery(query.id, { text: "❌ Please join the channel first!", show_alert: true });
      }
    }
  }
});

// Admin authentication
bot.onText(/\/admin (.+)/, (msg, match) => {
  const chatId = msg.chat.id;
  const pass = (match && match[1]) ? match[1].trim() : "";
  
  if (Number(chatId) !== Number(ALLOWED_ADMIN_ID)) {
    return bot.sendMessage(chatId, "❌ You are not authorized.");
  }
  
  if (pass !== ADMIN_PASSWORD) {
    return bot.sendMessage(chatId, "❌ Incorrect password.");
  }
  
  const db = readDB();
  if (!db.admins.includes(String(chatId))) {
    db.admins.push(String(chatId));
    writeDB(db);
  }
  
  bot.sendMessage(chatId, "✅ You are now an Admin! Use /adminhelp to see commands.");
});

// Admin help
bot.onText(/\/adminhelp/, (msg) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  let help = `🔑 *Admin Commands*\n\n`;
  help += `/setwelcome <text> - Set welcome message\n`;
  help += `/setforcesub @channel - Set force subscribe\n`;
  help += `/removeforcesub - Remove force subscribe\n`;
  help += `/setforcemsg <text> - Set force sub message\n`;
  help += `/setapi <key> - Set URL shortener API\n`;
  help += `/setautodelete <hours> - Set auto delete time\n`;
  help += `/toggleprotect - Toggle content protection\n`;
  help += `/stats - View bot statistics\n`;
  help += `/broadcast - Broadcast message to all users\n`;
  help += `/deleteall - Delete all files\n`;
  
  bot.sendMessage(chatId, help, { parse_mode: "Markdown" });
});

// Set welcome message
bot.onText(/\/setwelcome (.+)/, (msg, match) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  const text = match[1];
  const db = readDB();
  db.settings.welcomeMessage = text;
  writeDB(db);
  
  bot.sendMessage(chatId, "✅ Welcome message updated!");
});

// Set force subscribe
bot.onText(/\/setforcesub (@?\w+)/, (msg, match) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  const channel = match[1].startsWith('@') ? match[1] : '@' + match[1];
  const db = readDB();
  db.settings.forceSubChannel = channel;
  writeDB(db);
  
  bot.sendMessage(chatId, `✅ Force subscribe set to ${channel}`);
});

// Remove force subscribe
bot.onText(/\/removeforcesub/, (msg) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  const db = readDB();
  db.settings.forceSubChannel = null;
  writeDB(db);
  
  bot.sendMessage(chatId, "✅ Force subscribe removed!");
});

// Set force sub message
bot.onText(/\/setforcemsg (.+)/, (msg, match) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  const text = match[1];
  const db = readDB();
  db.settings.forceSubMessage = text;
  writeDB(db);
  
  bot.sendMessage(chatId, "✅ Force subscribe message updated!");
});

// Set API key
bot.onText(/\/setapi (.+)/, (msg, match) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  const apiKey = match[1].trim();
  const db = readDB();
  db.settings.apiKey = apiKey;
  writeDB(db);
  
  bot.sendMessage(chatId, "✅ API key saved!");
});

// Set auto delete hours
bot.onText(/\/setautodelete (\d+)/, (msg, match) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  const hours = parseInt(match[1]);
  const db = readDB();
  db.settings.autoDeleteHours = hours;
  writeDB(db);
  
  bot.sendMessage(chatId, `✅ Auto delete set to ${hours} hours!`);
});

// Toggle content protection
bot.onText(/\/toggleprotect/, (msg) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  const db = readDB();
  db.settings.protectContent = !db.settings.protectContent;
  writeDB(db);
  
  bot.sendMessage(chatId, `✅ Content protection is now ${db.settings.protectContent ? 'ON' : 'OFF'}!`);
});

// Stats
bot.onText(/\/stats/, (msg) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  const db = readDB();
  const filesCount = Object.keys(db.files).length;
  const batchesCount = Object.keys(db.batches).length;
  const usersCount = Object.keys(db.users).length;
  
  let stats = `📊 *Bot Statistics*\n\n`;
  stats += `📁 Total Files: ${filesCount}\n`;
  stats += `📦 Total Batches: ${batchesCount}\n`;
  stats += `👥 Total Users: ${usersCount}\n`;
  stats += `⚙️ Auto Delete: ${db.settings.autoDeleteHours}h\n`;
  stats += `🔒 Protection: ${db.settings.protectContent ? 'ON' : 'OFF'}\n`;
  stats += `📢 Force Sub: ${db.settings.forceSubChannel || 'None'}\n`;
  
  bot.sendMessage(chatId, stats, { parse_mode: "Markdown" });
});

// Broadcast
bot.onText(/\/broadcast/, (msg) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  bot.sendMessage(chatId, "📢 Send the message to broadcast (2 minutes):");
  
  const oneShot = async (m) => {
    if (!m.from || m.from.id !== chatId) return;
    
    const db = readDB();
    const users = Object.keys(db.users);
    let success = 0, failed = 0;
    
    bot.sendMessage(chatId, `📤 Broadcasting to ${users.length} users...`);
    
    for (const userId of users) {
      try {
        if (m.text) {
          await bot.sendMessage(userId, m.text);
        } else if (m.photo) {
          await bot.sendPhoto(userId, m.photo[m.photo.length - 1].file_id, { caption: m.caption });
        }
        success++;
      } catch (e) {
        failed++;
      }
      await new Promise(r => setTimeout(r, 50));
    }
    
    bot.sendMessage(chatId, `✅ Broadcast complete!\nSuccess: ${success}\nFailed: ${failed}`);
    bot.removeListener("message", oneShot);
  };
  
  bot.on("message", oneShot);
  setTimeout(() => bot.removeListener("message", oneShot), 2 * 60 * 1000);
});

// Delete all files
bot.onText(/\/deleteall/, (msg) => {
  const chatId = msg.chat.id;
  if (!isAdmin(chatId)) return;
  
  const keyboard = {
    inline_keyboard: [[
      { text: "✅ Yes, Delete All", callback_data: "confirm_delete_all" },
      { text: "❌ Cancel", callback_data: "cancel_delete" }
    ]]
  };
  
  bot.sendMessage(chatId, "⚠️ Are you sure you want to delete ALL files and batches?", {
    reply_markup: keyboard
  });
});

bot.on("callback_query", async (query) => {
  const chatId = query.message.chat.id;
  
  if (query.data === "confirm_delete_all" && isAdmin(chatId)) {
    const db = readDB();
    const filesCount = Object.keys(db.files).length;
    const batchesCount = Object.keys(db.batches).length;
    
    db.files = {};
    db.batches = {};
    writeDB(db);
    
    bot.answerCallbackQuery(query.id, { text: "✅ All files deleted!" });
    bot.editMessageText(`✅ Deleted ${filesCount} files and ${batchesCount} batches.`, {
      chat_id: chatId,
      message_id: query.message.message_id
    });
  } else if (query.data === "cancel_delete") {
    bot.answerCallbackQuery(query.id, { text: "Cancelled" });
    bot.deleteMessage(chatId, query.message.message_id);
  }
});

// File collection for batch
let batchCollector = {};

// Handle files
bot.on("message", async (msg) => {
  const chatId = msg.chat.id;
  
  // Skip commands
  if (msg.text && msg.text.startsWith('/')) return;
  
  // Check force subscription
  const db = readDB();
  if (db.settings.forceSubChannel) {
    const isSubscribed = await checkUserSubscription(chatId, db.settings.forceSubChannel);
    if (!isSubscribed) {
      const keyboard = {
        inline_keyboard: [[
          { text: "Join Channel", url: `https://t.me/${db.settings.forceSubChannel.replace('@', '')}` },
          { text: "✅ Verify", callback_data: "verify_subscription" }
        ]]
      };
      return bot.sendMessage(chatId, db.settings.forceSubMessage, {
        parse_mode: "Markdown",
        reply_markup: keyboard
      });
    }
  }
  
  // Save user
  if (!db.users[String(chatId)]) {
    db.users[String(chatId)] = {
      firstName: msg.from.first_name,
      username: msg.from.username,
      joinedAt: Date.now()
    };
    writeDB(db);
  }
  
  // Handle file messages
  if (msg.photo || msg.video || msg.document || msg.audio) {
    let fileData = {
      type: '',
      fileId: '',
      caption: msg.caption || '',
      uploadedBy: chatId
    };
    
    if (msg.photo) {
      fileData.type = 'photo';
      fileData.fileId = msg.photo[msg.photo.length - 1].file_id;
    } else if (msg.video) {
      fileData.type = 'video';
      fileData.fileId = msg.video.file_id;
    } else if (msg.document) {
      fileData.type = 'document';
      fileData.fileId = msg.document.file_id;
    } else if (msg.audio) {
      fileData.type = 'audio';
      fileData.fileId = msg.audio.file_id;
    }
    
    // Check if user is in batch mode
    if (batchCollector[chatId]) {
      batchCollector[chatId].files.push(fileData);
      
      const keyboard = {
        inline_keyboard: [[
          { text: `✅ Done (${batchCollector[chatId].files.length} files)`, callback_data: "finish_batch" },
          { text: "❌ Cancel", callback_data: "cancel_batch" }
        ]]
      };
      
      bot.sendMessage(chatId, `📁 File ${batchCollector[chatId].files.length} added! Send more or click Done.`, {
        reply_markup: keyboard
      });
    } else {
      // Single file
      const fileId = storeFile(fileData);
      const baseUrl = process.env.BASE_URL || `http://localhost:${PORT}`;
      const fileUrl = `${baseUrl}/f/${fileId}?user=${chatId}`;
      
      const keyboard = {
        inline_keyboard: [[
          { text: "🔗 Get Link", callback_data: `getlink_${fileId}` },
          { text: "📦 Add to Batch", callback_data: `addbatch_${fileId}` }
        ]]
      };
      
      bot.sendMessage(chatId, `✅ File saved! ID: \`${fileId}\`\n\nValid for ${db.settings.autoDeleteHours} hours.`, {
        parse_mode: "Markdown",
        reply_markup: keyboard
      });
    }
  }
});

// Handle file link generation
bot.on("callback_query", async (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;
  
  if (data.startsWith("getlink_")) {
    const fileId = data.replace("getlink_", "");
    const baseUrl = process.env.BASE_URL || `http://localhost:${PORT}`;
    const fileUrl = `${baseUrl}/f/${fileId}?user=${chatId}`;
    
    const db = readDB();
    const finalUrl = db.settings.apiKey ? await shortenUrl(fileUrl, db.settings.apiKey) : fileUrl;
    
    bot.answerCallbackQuery(query.id, { text: "Link generated!" });
    bot.sendMessage(chatId, `🔗 *Your File Link:*\n\n${finalUrl}\n\n📤 Share this link with anyone!`, {
      parse_mode: "Markdown"
    });
  }
  
  if (data.startsWith("addbatch_")) {
    const fileId = data.replace("addbatch_", "");
    const file = getFile(fileId);
    
    if (!batchCollector[chatId]) {
      batchCollector[chatId] = { files: [] };
    }
    
    batchCollector[chatId].files.push(file);
    
    bot.answerCallbackQuery(query.id, { text: "Added to batch!" });
    bot.sendMessage(chatId, `📦 Started batch collection! Send more files or /donebatch to finish.`);
  }
  
  if (data === "finish_batch") {
    if (!batchCollector[chatId] || batchCollector[chatId].files.length === 0) {
      return bot.answerCallbackQuery(query.id, { text: "No files in batch!", show_alert: true });
    }
    
    const batchId = storeBatch(batchCollector[chatId].files);
    const baseUrl = process.env.BASE_URL || `http://localhost:${PORT}`;
    const batchUrl = `${baseUrl}/b/${batchId}?user=${chatId}`;
    
    const db = readDB();
    const finalUrl = db.settings.apiKey ? await shortenUrl(batchUrl, db.settings.apiKey) : batchUrl;
    
    bot.answerCallbackQuery(query.id, { text: "Batch created!" });
    bot.sendMessage(chatId, `✅ *Batch Created!*\n\n📦 Files: ${batchCollector[chatId].files.length}\n🆔 ID: \`${batchId}\`\n🔗 Link:\n\n${finalUrl}\n\nValid for ${db.settings.autoDeleteHours} hours.`, {
      parse_mode: "Markdown"
    });
    
    delete batchCollector[chatId];
  }
  
  if (data === "cancel_batch") {
    delete batchCollector[chatId];
    bot.answerCallbackQuery(query.id, { text: "Batch cancelled" });
    bot.deleteMessage(chatId, query.message.message_id);
  }
});

// Done batch command
bot.onText(/\/donebatch/, async (msg) => {
  const chatId = msg.chat.id;
  
  if (!batchCollector[chatId] || batchCollector[chatId].files.length === 0) {
    return bot.sendMessage(chatId, "❌ No files in batch! Send files first.");
  }
  
  const batchId = storeBatch(batchCollector[chatId].files);
  const baseUrl = process.env.BASE_URL || `http://localhost:${PORT}`;
  const batchUrl = `${baseUrl}/b/${batchId}?user=${chatId}`;
  
  const db = readDB();
  const finalUrl = db.settings.apiKey ? await shortenUrl(batchUrl, db.settings.apiKey) : batchUrl;
  
  bot.sendMessage(chatId, `✅ *Batch Created!*\n\n📦 Files: ${batchCollector[chatId].files.length}\n🆔 ID: \`${batchId}\`\n🔗 Link:\n\n${finalUrl}\n\nValid for ${db.settings.autoDeleteHours} hours.`, {
    parse_mode: "Markdown"
  });
  
  delete batchCollector[chatId];
});

// Cancel batch command
bot.onText(/\/cancelbatch/, (msg) => {
  const chatId = msg.chat.id;
  delete batchCollector[chatId];
  bot.sendMessage(chatId, "❌ Batch cancelled.");
});

bot.on("polling_error", (error) => {
  console.error("Polling error:", error.code);
});

app.listen(PORT, () => {
  console.log(`${BRAND_NAME} Bot is running on port ${PORT}`);
  console.log(`Developer: ${DEVELOPER}`);
});

process.on("SIGINT", () => { 
  try { backupDB(); } catch (e){} 
  process.exit(); 
});

process.on("SIGTERM", () => { 
  try { backupDB(); } catch (e){} 
  process.exit(); 
});
