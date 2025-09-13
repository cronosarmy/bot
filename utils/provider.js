const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const jwt = require('jsonwebtoken');
require('dotenv').config();

function generateJwt() {
  const privateKey = fs.readFileSync(path.resolve(__dirname, '../private.pem'), 'utf8');
  const payload = {
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 600,
  };
  return jwt.sign(payload, privateKey, { algorithm: 'RS256' });
}

async function initializeProvider(source = 'default', options = {}) {
  const { skipJwt = false } = options;
  let rpcUrl = process.env.RPC_URL;

  if (!rpcUrl) {
    throw new Error('Missing RPC_URL in environment');
  }

  if (!skipJwt) {
    try {
      const token = generateJwt();
      console.log(`✅ JWT enabled: generating token for RPC connection (${source})`);
      console.warn(`❌ JWT currently unsupported due to ethers.js header issue. Skipping.`);
      return new ethers.JsonRpcProvider(rpcUrl);
    } catch (err) {
      console.error(`❌ JWT provider failed:`, err.message);
      throw err;
    }
  } else {
    console.warn(`⚠️ JWT disabled via .env for provider (${source})`);
    return new ethers.JsonRpcProvider(rpcUrl);
  }
}

module.exports = {
  initializeProvider
};
