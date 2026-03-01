require('dotenv').config();
const { MongoClient } = require('mongodb');

const URI = process.env.REACT_APP_MONGODB_URI || process.env.MONGODB_URI;
if (!URI) {
  console.log('FAIL: No MongoDB URI in .env (REACT_APP_MONGODB_URI or MONGODB_URI)');
  process.exit(1);
}

(async () => {
  try {
    const client = await MongoClient.connect(URI, { serverSelectionTimeoutMS: 10000 });
    const db = client.db('chatapp');
    await db.command({ ping: 1 });
    console.log('OK: MongoDB connection successful.');
    await client.close();
  } catch (e) {
    console.log('FAIL:', e.message);
    process.exit(1);
  }
})();
