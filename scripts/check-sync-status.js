const { ethers } = require("hardhat");

/**
 * Script to check synchronization status for users
 * 
 * Usage:
 *   npx hardhat run scripts/check-sync-status.js --network <network>
 * 
 * Environment variables:
 * - TOKEN_SALE_ADDRESS: Address of the TokenSaleLedger contract
 * - USER_ADDRESS: User address to check (optional, will check all from file if not set)
 * - USERS_FILE: Path to JSON file with user addresses (default: data/check-users.json)
 */

async function main() {
    const [signer] = await ethers.getSigners();
    console.log("\n==========================================");
    console.log("Check Synchronization Status");
    console.log("==========================================\n");
    console.log(`Network: ${network.name}`);
    console.log(`Signer: ${signer.address}\n`);

    const tokenSaleAddress = process.env.TOKEN_SALE_ADDRESS;
    if (!tokenSaleAddress) {
        throw new Error("TOKEN_SALE_ADDRESS environment variable not set");
    }

    if (!ethers.utils.isAddress(tokenSaleAddress)) {
        throw new Error(`Invalid TOKEN_SALE_ADDRESS: ${tokenSaleAddress}`);
    }

    const TokenSaleLedger = await ethers.getContractFactory("TokenSaleLedger");
    const tokenSale = TokenSaleLedger.attach(tokenSaleAddress);

    console.log(`TokenSaleLedger: ${tokenSale.address}\n`);

    let usersToCheck = [];

    const singleUserAddress = process.env.USER_ADDRESS;
    if (singleUserAddress) {
        if (!ethers.utils.isAddress(singleUserAddress)) {
            throw new Error(`Invalid USER_ADDRESS: ${singleUserAddress}`);
        }
        usersToCheck.push(singleUserAddress);
    } else {
        const fs = require("fs");
        const path = require("path");
        const usersFile = process.env.USERS_FILE || path.join(__dirname, "..", "data", "check-users.json");
        
        if (fs.existsSync(usersFile)) {
            try {
                const fileContent = fs.readFileSync(usersFile, "utf-8");
                const data = JSON.parse(fileContent);
                usersToCheck = data.users || [];
            } catch (error) {
                throw new Error(`Failed to parse users file: ${error.message}`);
            }
        } else {
            throw new Error(`Users file not found: ${usersFile}. Set USER_ADDRESS or create the file.`);
        }
    }

    if (usersToCheck.length === 0) {
        console.log("⚠️  No users to check. Exiting.\n");
        return;
    }

    console.log(`📋 Checking ${usersToCheck.length} user(s)...\n`);

    const tierNames = ["PrivateSale", "PublicSale"];

    for (let i = 0; i < usersToCheck.length; i++) {
        const userAddress = usersToCheck[i];

        if (!ethers.utils.isAddress(userAddress)) {
            console.log(`⚠️  Skipping invalid address: ${userAddress}\n`);
            continue;
        }

        console.log(`[${i + 1}/${usersToCheck.length}] User: ${userAddress}`);

        for (let tier = 0; tier < 2; tier++) {
            const tierName = tierNames[tier];
            const userPurchase = await tokenSale.userPurchases(userAddress, tier);
            const isCouponRedeemed = await tokenSale.isCouponRedeemed(userAddress, tier);
            const tierConfig = await tokenSale.tierConfigs(tier);

            console.log(`  ${tierName}:`);
            console.log(`    Purchased: ${ethers.utils.formatUnits(userPurchase, 18)} tokens`);
            console.log(`    Purchase Limit: ${ethers.utils.formatUnits(tierConfig.purchaseLimit, 18)} tokens`);
            console.log(`    Remaining: ${ethers.utils.formatUnits(tierConfig.purchaseLimit.sub(userPurchase), 18)} tokens`);
            console.log(`    Coupon Redeemed: ${isCouponRedeemed ? "✅ Yes" : "❌ No"}`);
        }
        console.log("");
    }

    const totalSold = await tokenSale.totalSold();
    const totalHardCap = await tokenSale.totalHardCap();
    const privateTier = await tokenSale.tierConfigs(0);
    const publicTier = await tokenSale.tierConfigs(1);

    console.log("==========================================");
    console.log("Contract Summary");
    console.log("==========================================");
    console.log(`Total Sold: ${ethers.utils.formatUnits(totalSold, 18)} tokens`);
    console.log(`Total Hard Cap: ${ethers.utils.formatUnits(totalHardCap, 18)} tokens`);
    console.log(`Remaining: ${ethers.utils.formatUnits(totalHardCap.sub(totalSold), 18)} tokens\n`);
    console.log(`PrivateSale:`);
    console.log(`  Sold: ${ethers.utils.formatUnits(privateTier.soldAmount, 18)} tokens`);
    console.log(`  Cap: ${ethers.utils.formatUnits(privateTier.allocationCap, 18)} tokens`);
    console.log(`  Remaining: ${ethers.utils.formatUnits(privateTier.allocationCap.sub(privateTier.soldAmount), 18)} tokens\n`);
    console.log(`PublicSale:`);
    console.log(`  Sold: ${ethers.utils.formatUnits(publicTier.soldAmount, 18)} tokens`);
    console.log(`  Cap: ${ethers.utils.formatUnits(publicTier.allocationCap, 18)} tokens`);
    console.log(`  Remaining: ${ethers.utils.formatUnits(publicTier.allocationCap.sub(publicTier.soldAmount), 18)} tokens`);
    console.log("==========================================\n");
}

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error(error);
        process.exit(1);
    });
