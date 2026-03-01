const { MongoClient } = require("mongodb");

const URI = "mongodb+srv://ilmo04:041193@cluster0.roblpri.mongodb.net/?appName=Cluster0";

(async () => {
  try {
    const client = await MongoClient.connect(URI);
    console.log("CONNECTED");
    await client.close();
  } catch (e) {
    console.log("NOT CONNECTED", e.message);
  }
})();