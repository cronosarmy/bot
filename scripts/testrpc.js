require('dotenv').config();
const { initializeProvider } = require('../utils/provider');

const useJwt = process.env.USE_JWT !== 'false';

async function testRpc() {
  try {
    const provider = await initializeProvider('rpc-test', { skipJwt: !useJwt });
    const chainId = await provider.send('eth_chainId', []);
    console.log('✅ Sonic RPC is live. Chain ID:', chainId);
  } catch (err) {
    console.error('❌ RPC connection failed:', err.message);
    process.exit(1);
  }
}

testRpc();