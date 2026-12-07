const { ethers } = require("hardhat");
const fs = require("fs");
const path = require("path");

/**
 * Script to synchronize purchases from one chain to another
 *
 * Usage:
 *   npx hardhat run scripts/sync-purchase.js --network <target-network>
 *
 * Environment variables:
 * - SYNC_DATA_FILE: Path to JSON file with sync data (default: data/sync-purchases.json)
 *
 * Sync data file format:
 * {
 *   "purchases": [
 *     {
 *       "user": "0x...",
 *       "amount": "1000",
 *       "tier": 0
 *     }
 *   ],
 *   "couponRedemptions": [
 *     {
 *       "user": "0x...",
 *       "tier": 0
 *     }
 *   ]
 * }
 */

async function main() {
	const [signer] = await ethers.getSigners();
	console.log("\n==========================================");
	console.log("Cross-Chain Purchase Synchronization");
	console.log("==========================================\n");
	console.log(`Network: ${network.name}`);
	console.log(`Sync Manager: ${signer.address}\n`);

	// Get deployed contract
	const tokenSaleAddress = process.env.TOKEN_SALE_ADDRESS;
	if (!tokenSaleAddress) {
		throw new Error("TOKEN_SALE_ADDRESS environment variable not set");
	}

	if (!ethers.utils.isAddress(tokenSaleAddress)) {
		throw new Error(`Invalid TOKEN_SALE_ADDRESS: ${tokenSaleAddress}`);
	}

	const TokenSaleLedger = await ethers.getContractFactory("TokenSaleLedger");
	const tokenSale = TokenSaleLedger.attach(tokenSaleAddress);

	console.log(`TokenSaleLedger: ${tokenSale.address}`);

	// Verify signer has SYNC_ROLE
	const SYNC_ROLE = await tokenSale.SYNC_ROLE();
	const ADMIN_ROLE = await tokenSale.ADMIN_ROLE();
	const hasSyncRole = await tokenSale.hasRole(SYNC_ROLE, signer.address);
	const hasAdminRole = await tokenSale.hasRole(ADMIN_ROLE, signer.address);

	if (!hasSyncRole && !hasAdminRole) {
		throw new Error(
			`Signer ${signer.address} does not have SYNC_ROLE or ADMIN_ROLE. Cannot sync purchases.`,
		);
	}

	console.log(`✅ Signer has ${hasSyncRole ? "SYNC_ROLE" : "ADMIN_ROLE"}\n`);

	// Load sync data
	const syncDataFile =
		process.env.SYNC_DATA_FILE ||
		path.join(__dirname, "..", "data", "sync-purchases.json");

	if (!fs.existsSync(syncDataFile)) {
		throw new Error(`Sync data file not found: ${syncDataFile}`);
	}

	let syncData;
	try {
		const fileContent = fs.readFileSync(syncDataFile, "utf-8");
		syncData = JSON.parse(fileContent);
	} catch (error) {
		throw new Error(`Failed to parse sync data file: ${error.message}`);
	}

	const purchases = syncData.purchases || [];
	const couponRedemptions = syncData.couponRedemptions || [];

	console.log(`📋 Found ${purchases.length} purchase(s) to sync`);
	console.log(
		`📋 Found ${couponRedemptions.length} coupon redemption(s) to sync\n`,
	);

	if (purchases.length === 0 && couponRedemptions.length === 0) {
		console.log("⚠️  No data to sync. Exiting.\n");
		return;
	}

	// Sync purchases
	if (purchases.length > 0) {
		console.log("🔄 Syncing purchases...\n");

		for (let i = 0; i < purchases.length; i++) {
			const purchase = purchases[i];
			const { user, amount, tier } = purchase;

			// Validate data
			if (!ethers.utils.isAddress(user)) {
				console.log(
					`  ⚠️  Skipping purchase ${i + 1}: Invalid user address (${user})`,
				);
				continue;
			}

			if (!amount || isNaN(amount)) {
				console.log(
					`  ⚠️  Skipping purchase ${i + 1}: Invalid amount (${amount})`,
				);
				continue;
			}

			if (tier !== 0 && tier !== 1) {
				console.log(`  ⚠️  Skipping purchase ${i + 1}: Invalid tier (${tier})`);
				continue;
			}

			const amountBN = ethers.utils.parseUnits(amount.toString(), 18);
			const tierName = tier === 0 ? "PrivateSale" : "PublicSale";

			console.log(`  [${i + 1}/${purchases.length}] Syncing purchase:`);
			console.log(`      User: ${user}`);
			console.log(
				`      Amount: ${ethers.utils.formatUnits(amountBN, 18)} tokens`,
			);
			console.log(`      Tier: ${tierName}`);

			try {
				const tx = await tokenSale.syncPurchase(user, amountBN, tier);
				console.log(`      Transaction: ${tx.hash}`);
				const receipt = await tx.wait();
				console.log(
					`      ✅ Synced (Gas used: ${receipt.gasUsed.toString()})\n`,
				);
			} catch (error) {
				console.log(`      ❌ Failed: ${error.message}\n`);
			}
		}
	}

	// Sync coupon redemptions
	if (couponRedemptions.length > 0) {
		console.log("🎟️  Syncing coupon redemptions...\n");

		for (let i = 0; i < couponRedemptions.length; i++) {
			const redemption = couponRedemptions[i];
			const { user, couponAmount, tier } = redemption;

			// Validate data
			if (!ethers.utils.isAddress(user)) {
				console.log(
					`  ⚠️  Skipping redemption ${i + 1}: Invalid user address (${user})`,
				);
				continue;
			}

			if (!couponAmount || couponAmount === "0" || couponAmount === 0) {
				console.log(
					`  ⚠️  Skipping redemption ${i + 1}: Missing or zero coupon amount`,
				);
				continue;
			}

			if (tier !== 0 && tier !== 1) {
				console.log(
					`  ⚠️  Skipping redemption ${i + 1}: Invalid tier (${tier})`,
				);
				continue;
			}

			const tierName = tier === 0 ? "PrivateSale" : "PublicSale";
			const amountBN = ethers.BigNumber.from(couponAmount);

			console.log(
				`  [${i + 1}/${couponRedemptions.length}] Syncing coupon redemption:`,
			);
			console.log(`      User: ${user}`);
			console.log(
				`      Coupon Amount: ${ethers.utils.formatUnits(amountBN, 18)} tokens`,
			);
			console.log(`      Tier: ${tierName}`);

			try {
				const tx = await tokenSale.syncCouponRedemption(user, amountBN, tier);
				console.log(`      Transaction: ${tx.hash}`);
				const receipt = await tx.wait();
				console.log(
					`      ✅ Synced (Gas used: ${receipt.gasUsed.toString()})\n`,
				);
			} catch (error) {
				console.log(`      ❌ Failed: ${error.message}\n`);
			}
		}
	}

	console.log("==========================================");
	console.log("✅ Synchronization complete!");
	console.log("==========================================\n");
}

main()
	.then(() => process.exit(0))
	.catch((error) => {
		console.error(error);
		process.exit(1);
	});
