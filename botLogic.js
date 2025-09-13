
const TelegramBot = require('node-telegram-bot-api');
const { ethers } = require('ethers');
const crypto = require('crypto');
const mongoose = require('mongoose');
const express = require('express');
const bodyParser = require('body-parser');
const { initializeProvider } = require('./utils/provider');

console.log("ENV VARS:", {
  USE_JWT: process.env.USE_JWT,
  RPC_URL: process.env.RPC_URL,
  NODE_ENV: process.env.NODE_ENV
});

// **SECURE CONFIGURATION**
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("Bot token missing! Set TELEGRAM_BOT_TOKEN in .env");

const secretToken = process.env.SECRET_TOKEN;
if (!secretToken) throw new Error("Secret token missing! Set SECRET_TOKEN in .env");

const encryptionKey = process.env.ENCRYPTION_KEY;
if (!encryptionKey || !/^[0-9a-fA-F]{64}$/.test(encryptionKey)) {
  throw new Error("ENCRYPTION_KEY must be a 64-character hex string (32 bytes). Set it in your .env file.");
}require('dotenv').config();


const bot = new TelegramBot(token, { polling: false });

function encrypt(text) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(encryptionKey, 'hex'), iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  return iv.toString('hex') + ':' + encrypted;
}

function decrypt(text) {
  const parts = text.split(':');
  const iv = Buffer.from(parts.shift(), 'hex');
  const encryptedText = Buffer.from(parts.join(':'), 'hex');
  const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(encryptionKey, 'hex'), iv);
  let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

let provider;


async function startBot() {
  try {
    provider = await initializeProvider();
    const network = await provider.getNetwork();
    console.log("Connected to network:", network);

    bot.command('start', ctx => ctx.reply('Bot is live!'));

    await bot.launch();
    console.log("✅ Telegram bot launched and listening...");
  } catch (err) {
    console.error("Failed to start bot due to provider error:", err);
    process.exit(1);
  }
}


// **DEX CONFIGURATION**
const DEX_ROUTER_ADDRESS = '0x5543c6176FEb9B4b179078205d7C29EEa2e2d695';
const WRAPPED_SONIC_ADDRESS = '0x...'; // Replace with actual WS address
const DEX_ROUTER_ABI = ["function swapExactETHForTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline) external payable returns (uint256[] memory amounts)"];
const ERC20_ABI = ["function name() view returns (string)", "function symbol() view returns (string)", "function decimals() view returns (uint8)", "function balanceOf(address) view returns (uint256)"];

// **MONGODB CONNECTION**
const mongoUri = process.env.MONGO_URI || 'mongodb://localhost/sonicTradingBot';
mongoose.connect(mongoUri)
  .then(() => console.log("✅ Connected to MongoDB"))
  .catch(err => {
    console.error("MongoDB connection error:", err.message);
    process.exit(1); // Exit if connection fails
  });

const UserSchema = new mongoose.Schema({
  chatId: String,
  encryptedPrivateKey: String,
  buyAmount: { type: Number, default: 0 },
  snipeAmount: { type: Number, default: 0 },
  snipeActive: { type: Boolean, default: false },
  portfolio: { type: Object, default: {} },
  transactions: { type: Array, default: [] }
});
const User = mongoose.model('User', UserSchema);

// **BOT CONFIGURATION**
const app = express();
app.get('/', (req, res) => {
  res.status(200).send('Bot is running');
});
app.use(bodyParser.json());

const cooldowns = new Map();
const pendingActions = {};
const snipeListeners = new Map();

// ✅ Register webhook with Fly app URL
const webhookUrl = `https://${process.env.FLY_APP_NAME}.fly.dev/webhook`;
bot.setWebHook(webhookUrl, { secret_token: secretToken })
  .then(() => console.log(`✅ Webhook set to ${webhookUrl}`))
  .catch(err => console.error("❌ Failed to set webhook:", err.message));

async function generateWallet(chatId) {
  try {
    const wallet = ethers.Wallet.createRandom();
    const privateKey = wallet.privateKey;
    if (privateKey.length !== 66 || !privateKey.startsWith('0x')) {
      throw new Error("Generated private key is invalid");
    }
    const encryptedKey = encrypt(privateKey);
    await User.findOneAndUpdate(
      { chatId },
      { encryptedPrivateKey: encryptedKey },
      { upsert: true, new: true }
    );
    bot.sendMessage(chatId, `✅ New Sonic wallet generated!\nAddress: ${wallet.address}\nPrivate key stored securely. Fund this address with S to start trading.`);
  } catch (error) {
    bot.sendMessage(chatId, `❌ Error generating wallet: ${error.message}`);
  }
}

function isOnCooldown(chatId, command, timeLimit = 5000) {
  const key = `${chatId}_${command}`;
  if (cooldowns.has(key)) return true;
  cooldowns.set(key, Date.now());
  setTimeout(() => cooldowns.delete(key), timeLimit);
  return false;
}

app.post('/webhook', (req, res) => {
  const receivedToken = req.headers['x-telegram-bot-api-secret-token'];
  console.log("Webhook received with secret token:", receivedToken); // Debug log
  if (receivedToken !== secretToken) {
    console.log("Invalid secret token, rejecting request");
    return res.status(403).send('Invalid secret token');
  }
  bot.processUpdate(req.body);
  res.status(200).send('OK');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  await User.findOneAndUpdate({ chatId }, {}, { upsert: true, new: true });

  const opts = {
    reply_markup: {
      inline_keyboard: [
        [{ text: "💸 Grab Sonic Tokens", callback_data: 'buy' }],
        [{ text: "💰 Dump Sonic Tokens", callback_data: 'sell' }],
        [{ text: "🎯 Snipe New Tokens", callback_data: 'snipe' }],
        [{ text: "📈 Check My Stash", callback_data: 'portfolio' }],
        [{ text: "🔐 My Sonic Wallet", callback_data: 'wallet' }]
      ]
    }
  };

  bot.sendMessage(chatId, "👋 Hello! I'm your DUMBASS Telegram bot MADE FOR SONIC. How can I help you today?", opts);
});

bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const action = query.data;

  const user = await User.findOne({ chatId });
  if (action !== 'wallet' && !user.encryptedPrivateKey) {
    bot.sendMessage(chatId, "🔐 Please set up your wallet first using the 'My Sonic Wallet' button.");
    return;
  }

  if (isOnCooldown(chatId, action)) {
    bot.sendMessage(chatId, "⏳ Please wait before using this action again.");
    return;
  }

  if (action === 'buy') {
    pendingActions[chatId] = 'buy';
    bot.sendMessage(chatId, "📥 Send the token contract address and amount of S to grab (e.g., '0x123... 0.1').");
  } else if (action === 'sell') {
    pendingActions[chatId] = 'sell';
    bot.sendMessage(chatId, "📤 Send the token contract address and percentage to dump (e.g., '0x123... 50').");
  } else if (action === 'snipe') {
    user.snipeActive = !user.snipeActive;
    await user.save();
    bot.sendMessage(chatId, `🎯 Snipe mode ${user.snipeActive ? 'activated' : 'deactivated'}! New tokens will be detected automatically.`);
    if (user.snipeActive) {
      monitorNewTokens(chatId);
    } else {
      const listener = snipeListeners.get(chatId);
      if (listener) {
        provider.off('block', listener);
        snipeListeners.delete(chatId);
      }
    }
  } else if (action === 'portfolio') {
    displayPortfolio(chatId);
  } else if (action === 'wallet') {
    bot.sendMessage(chatId, "🔑 Send your Sonic wallet private key to import (64 hex chars with '0x' prefix), or type 'generate' to create a new one.");
  } else if (action.startsWith('snipe_buy_')) {
    const tokenAddress = action.split('_')[2];
    pendingActions[chatId] = 'buy';
    bot.sendMessage(chatId, `💸 Send the amount of S to buy for ${tokenAddress} (e.g., '0.1').`);
  }

  bot.answerCallbackQuery(query.id);
});

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text;

  if (!text.startsWith('/')) {
    const user = await User.findOne({ chatId });
    if (!user.encryptedPrivateKey) {
      if (text.toLowerCase() === 'generate') {
        await generateWallet(chatId);
      } else if (text.startsWith('0x')) {
        try {
          if (text.length !== 66 || !/^[0-9a-fA-F]{64}$/.test(text.slice(2))) {
            throw new Error("Private key must be 64 hex characters long (plus '0x' prefix)");
          }
          const wallet = new ethers.Wallet(text, provider);
          user.encryptedPrivateKey = encrypt(text);
          await user.save();
          const balance = await provider.getBalance(wallet.address);
          bot.sendMessage(chatId, `✅ Wallet imported!\nAddress: ${wallet.address}\nBalance: ${ethers.formatEther(balance)} S`);
        } catch (error) {
          bot.sendMessage(chatId, `❌ Invalid private key: ${error.message}`);
        }
      } else {
        bot.sendMessage(chatId, "🔑 Please send a valid private key (64 hex chars with '0x' prefix) or type 'generate'.");
      }
      return;
    }

    if (pendingActions[chatId]) {
      if (pendingActions[chatId] === 'buy') {
        const [tokenAddress, amount] = text.includes(' ') ? text.split(' ') : [null, text];
        if (!tokenAddress) {
          handleBuy(chatId, null, amount);
        } else if (tokenAddress && amount) {
          handleBuy(chatId, tokenAddress, amount);
        } else {
          bot.sendMessage(chatId, "📋 Invalid format. Use 'TOKEN_ADDRESS AMOUNT' or 'AMOUNT' for sniping.");
        }
      } else if (pendingActions[chatId] === 'sell') {
        const [tokenAddress, percentage] = text.split(' ');
        if (tokenAddress && percentage) {
          handleSell(chatId, tokenAddress, percentage);
        } else {
          bot.sendMessage(chatId, "📋 Invalid format. Use 'TOKEN_ADDRESS PERCENTAGE'.");
        }
      }
      delete pendingActions[chatId];
      return;
    }

    bot.sendMessage(chatId, `💬 You said: ${text}`);
  } else if (text === '/generate_wallet') {
    await generateWallet(chatId);
  }
});

async function monitorNewTokens(chatId) {
  const user = await User.findOne({ chatId });
  if (!user.snipeActive) return;

  const listener = async (blockNumber) => {
    const updatedUser = await User.findOne({ chatId }); // Re-fetch user to check snipeActive
    if (!updatedUser.snipeActive) return;

    try {
      console.log(`[Snipe] Processing block ${blockNumber} for chat ${chatId}`);
      let block = await provider.getBlockWithTransactions(blockNumber);
      let transactions = block.transactions || [];
      if (!transactions.length) {
        block = await provider.getBlock(blockNumber);
        transactions = await Promise.all(block.transactions.map(async (txHash) => {
          try { return await provider.getTransaction(txHash); } catch (err) { console.error(`Failed to fetch tx ${txHash}: ${err.message}`); return null; }
        })).then(results => results.filter(tx => tx !== null));
      }
      for (const tx of transactions) {
        if (tx.to) continue;
        const receipt = await provider.getTransactionReceipt(tx.hash);
        if (receipt?.contractAddress) {
          const tokenInfo = await isTokenContract(receipt.contractAddress);
          if (tokenInfo.isToken) {
            const message = `🎉 New Sonic token detected!\nAddress: ${receipt.contractAddress}\nName: ${tokenInfo.name}\nSymbol: ${tokenInfo.symbol}`;
            bot.sendMessage(chatId, message, {
              reply_markup: { inline_keyboard: [[{ text: "💸 Grab Now", callback_data: `snipe_buy_${receipt.contractAddress}` }]] }
            });
          }
        }
      }
    } catch (error) {
      console.error(`[Snipe] Error for chat ${chatId} in block ${blockNumber}:`, error);
      bot.sendMessage(chatId, `❌ Error monitoring new tokens: ${error.message}`);
    }
  };

  provider.on('block', listener);
  snipeListeners.set(chatId, listener);
}

async function isTokenContract(contractAddress) {
  const contract = new ethers.Contract(contractAddress, ERC20_ABI, provider);
  try {
    const [name, symbol] = await Promise.all([contract.name(), contract.symbol()]);
    return { isToken: true, name, symbol };
  } catch (error) {
    return { isToken: false };
  }
}

async function handleBuy(chatId, tokenAddress, amount) {
  try {
    const user = await User.findOne({ chatId });
    const wallet = new ethers.Wallet(decrypt(user.encryptedPrivateKey), provider);
    const amountInWei = ethers.parseEther(amount.toString());

    const dexRouter = new ethers.Contract(DEX_ROUTER_ADDRESS, DEX_ROUTER_ABI, wallet);
    const path = [WRAPPED_SONIC_ADDRESS, tokenAddress];
    const deadline = Math.floor(Date.now() / 1000) + 300;
    const tx = await dexRouter.swapExactETHForTokens(0, path, wallet.address, deadline, { value: amountInWei });
    await tx.wait();

    user.portfolio[tokenAddress || 'new_token'] = user.portfolio[tokenAddress || 'new_token'] || { amount: 0 };
    user.portfolio[tokenAddress || 'new_token'].amount += parseFloat(amount);
    user.transactions.push({ type: 'buy', tokenAddress: tokenAddress || 'new_token', amount: parseFloat(amount), txHash: tx.hash, timestamp: new Date() });
    await user.save();

    bot.sendMessage(chatId, `✅ Bought ${amount} of ${tokenAddress || 'new token'}!\nTx Hash: ${tx.hash}`);
  } catch (error) {
    bot.sendMessage(chatId, `❌ Buy failed: ${error.message}`);
  }
}

async function handleSell(chatId, tokenAddress, percentage) {
  try {
    const user = await User.findOne({ chatId });
    const wallet = new ethers.Wallet(decrypt(user.encryptedPrivateKey), provider);
    if (!user.portfolio[tokenAddress]) {
      bot.sendMessage(chatId, "❌ You don't hold this token!");
      return;
    }
    const currentAmount = user.portfolio[tokenAddress].amount;
    const sellAmount = (currentAmount * parseFloat(percentage)) / 100;
    user.portfolio[tokenAddress].amount -= sellAmount;
    if (user.portfolio[tokenAddress].amount <= 0) delete user.portfolio[tokenAddress];
    await user.save();

    bot.sendMessage(chatId, `✅ Sold ${percentage}% of ${tokenAddress} (${sellAmount} tokens)... (DEX sell integration pending)`);
  } catch (error) {
    bot.sendMessage(chatId, `❌ Sell failed: ${error.message}`);
  }
}

async function displayPortfolio(chatId) {
  try {
    const user = await User.findOne({ chatId });
    const wallet = new ethers.Wallet(decrypt(user.encryptedPrivateKey), provider);
    const balance = await provider.getBalance(wallet.address);
    let message = `🔐 Your Sonic Wallet:\nAddress: ${wallet.address}\nBalance: ${ethers.formatEther(balance)} S\n\n📊 Portfolio:\n`;
    if (Object.keys(user.portfolio).length === 0) {
      message += "No tokens held yet.";
    } else {
      for (const [token, data] of Object.entries(user.portfolio)) {
        message += `${token}: ${data.amount} tokens\n`;
      }
    }
    bot.sendMessage(chatId, message);
  } catch (error) {
    bot.sendMessage(chatId, `❌ Error displaying portfolio: ${error.message}`);
  }
}

startBot().then(() => {
  console.log("🚀 Secure Sonic Trading Bot is running...");
}).catch(err => {
  console.error("Failed to start bot:", err);
  process.exit(1);
});

module.exports = {
  bot,
  connectToMongoDB
};
