const { bot, connectToMongoDB } = require('../botLogic');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    await connectToMongoDB();

    const secretToken = process.env.SECRET_TOKEN;
    const receivedToken = req.headers['x-telegram-bot-api-secret-token'];
    console.log('Received Telegram webhook:', req.body);

    if (receivedToken !== secretToken) {
      console.log('❌ Invalid secret token');
      return res.status(403).send('Invalid secret token');
    }

    await bot.processUpdate(req.body);
    res.status(200).send('OK');
  } catch (err) {
    console.error('❌ Webhook error:', err);
    res.status(500).send('Internal Server Error');
  }
};
