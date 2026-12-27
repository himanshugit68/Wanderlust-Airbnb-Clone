const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const mongoose = require("mongoose");
const { cloudinary } = require("../cloudConfig.js");
const Listing = require("../models/listing.js");
const User = require("../models/user.js");
const initData = require("./data.js");

const CATEGORY_MAP = {
  "Cozy Beachfront Cottage": "trending",
  "Modern Loft in Downtown": "iconic-cities",
  "Mountain Retreat": "mountains",
  "Historic Villa in Tuscany": "farms",
  "Secluded Treehouse Getaway": "camping",
  "Beachfront Paradise": "pools",
  "Rustic Cabin by the Lake": "boats",
  "Luxury Penthouse with City Views": "iconic-cities",
  "Ski-In/Ski-Out Chalet": "arctic",
  "Safari Lodge in the Serengeti": "camping",
  "Historic Canal House": "iconic-cities",
  "Private Island Retreat": "boats",
  "Charming Cottage in the Cotswolds": "rooms",
  "Historic Brownstone in Boston": "iconic-cities",
  "Beachfront Bungalow in Bali": "pools",
  "Mountain View Cabin in Banff": "mountains",
  "Art Deco Apartment in Miami": "rooms",
  "Tropical Villa in Phuket": "pools",
  "Historic Castle in Scotland": "castles",
  "Desert Oasis in Dubai": "pools",
  "Rustic Log Cabin in Montana": "mountains",
  "Beachfront Villa in Greece": "pools",
  "Eco-Friendly Treehouse Retreat": "camping",
  "Historic Cottage in Charleston": "rooms",
  "Modern Apartment in Tokyo": "iconic-cities",
  "Lakefront Cabin in New Hampshire": "boats",
  "Luxury Villa in the Maldives": "boats",
  "Ski Chalet in Aspen": "arctic",
  "Secluded Beach House in Costa Rica": "trending",
  "Cozy Beach House": "trending",
  "Mountain View Cabin": "mountains",
  "Luxury City Apartment": "iconic-cities",
  "Desert Camp Experience": "camping",
  "Lake Side Villa": "castles",
  "Snowy Igloo Stay": "domes",
  "Farmhouse Retreat": "farms",
  "Hilltop Cottage": "mountains",
};

function getArgValue(prefix) {
  const arg = process.argv.find((a) => a.startsWith(prefix));
  return arg ? arg.slice(prefix.length) : null;
}

const isDryRun = process.argv.includes("--dry-run");
const limitRaw = getArgValue("--limit=");
const limit = limitRaw ? Number.parseInt(limitRaw, 10) : initData.data.length;
const ownerArg = getArgValue("--owner=") || process.env.SEED_OWNER_ID || null;

if (!Number.isInteger(limit) || limit <= 0) {
  console.error("Invalid --limit value. Provide a positive integer, e.g. --limit=10");
  process.exit(1);
}

const requiredEnv = ["ATLASDB_URL", "CLOUD_NAME", "CLOUD_API_KEY", "CLOUD_API_SECRET"];
const missingEnv = requiredEnv.filter((key) => !process.env[key]);
if (missingEnv.length > 0 && !isDryRun) {
  console.error(`Missing environment variables in .env: ${missingEnv.join(", ")}`);
  process.exit(1);
}

async function resolveOwner() {
  if (ownerArg) {
    if (!mongoose.Types.ObjectId.isValid(ownerArg)) {
      throw new Error(`Invalid owner ObjectId: ${ownerArg}`);
    }
    const owner = await User.findById(ownerArg);
    if (!owner) {
      throw new Error(`No user found with _id ${ownerArg}`);
    }
    return owner;
  }

  const owner = await User.findOne({});
  if (!owner) {
    throw new Error(
      "No users exist in MongoDB yet. Sign up once on your app, or pass --owner=<user_id>."
    );
  }
  return owner;
}

async function main() {
  const items = initData.data.slice(0, limit);

  if (isDryRun) {
    console.log(`DRY RUN: ${items.length} listing(s) would be processed (no DB/Cloudinary writes):`);
    for (const item of items) {
      const category = CATEGORY_MAP[item.title] || "trending";
      console.log(`- [${category}] ${item.title} (${item.location}, ${item.country}) - ${item.price}`);
    }
    return;
  }

  await mongoose.connect(process.env.ATLASDB_URL);
  console.log("Connected to MongoDB Atlas");

  try {
    const owner = await resolveOwner();
    console.log(`Using owner: ${owner.username || owner.email} (${owner._id})`);

    let added = 0;
    let skipped = 0;
    let failed = 0;

    for (const item of items) {
      const existing = await Listing.findOne({
        title: item.title,
        location: item.location,
      });
      if (existing) {
        console.log(`SKIP (already exists): ${item.title} — ${item.location}`);
        skipped += 1;
        continue;
      }

      const imageUrl = item.image && item.image.url;
      if (!imageUrl) {
        console.warn(`SKIP (missing image URL): ${item.title}`);
        skipped += 1;
        continue;
      }

      let uploaded;
      try {
        uploaded = await cloudinary.uploader.upload(imageUrl, {
          folder: "wanderlust_DEV",
          resource_type: "image",
        });

        const category = CATEGORY_MAP[item.title] || "trending";
        const listing = new Listing({
          title: item.title,
          description: item.description,
          price: item.price,
          location: item.location,
          country: item.country,
          category,
          owner: owner._id,
          image: {
            url: uploaded.secure_url,
            filename: uploaded.public_id,
          },
        });

        await listing.save();
        console.log(`ADDED [${category}]: ${item.title} -> ${uploaded.public_id}`);
        added += 1;
      } catch (err) {
        failed += 1;
        console.error(`FAILED: ${item.title} — ${err.message}`);
        if (uploaded && uploaded.public_id) {
          try {
            await cloudinary.uploader.destroy(uploaded.public_id);
            console.log(`  Cleaned up orphan Cloudinary image: ${uploaded.public_id}`);
          } catch (cleanupErr) {
            console.error(
              `  Could not clean up Cloudinary image ${uploaded.public_id}: ${cleanupErr.message}`
            );
          }
        }
      }
    }

    console.log(`\nDone. Added: ${added}, Skipped: ${skipped}, Failed: ${failed}`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error("Seed script error:", err.message);
  process.exit(1);
});
