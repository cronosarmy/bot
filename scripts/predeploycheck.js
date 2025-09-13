require('dotenv').config();
const mongoose = require('mongoose');
const { initializeProvider } = require('../utils/provider');

const useJwt = process.env.USE_JWT !== 'false';

async function checkMongo() {
  console.log("🔍 Checking MongoDB connection...");
  try {
    await mongoose.connect(process.env.MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true });
    console.log("✅ MongoDB connected successfully.");
    await mongoose.disconnect();
    return true;
  } catch (err) {
    console.error("❌ MongoDB connection failed:", err.message);
    return false;
  }
}

async function checkRpc() {
  console.log("🔍 Checking Sonic RPC connection...");
  try {
    const provider = await initializeProvider("predeploy-check", { skipJwt: !useJwt });
    const chainId = await provider.send("eth_chainId", []);
    console.log("✅ Sonic RPC is live. Chain ID:", chainId);
    return true;
  } catch (err) {
    console.error("❌ Sonic RPC connection failed:", err.message);
    return false;
  }
}

async function main() {
  console.log("🚀 Running pre-deploy checks...");
  const mongoOk = await checkMongo();
  const rpcOk = await checkRpc();
  if (mongoOk && rpcOk) {
    console.log("✅ All systems GO — ready for fly deploy!");
  } else {
    console.error("❌ Pre-deploy check failed. Fix issues before deploying.");
    process.exit(1);
  }
}

// Export check functions for use in bot
module.exports = {
  checkMongo,
  checkRpc
};

if (require.main === module) {
  main();
}
