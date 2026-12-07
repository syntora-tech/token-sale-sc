const { ethers } = require("hardhat");

/**
 * Script to grant SYNC_ROLE to an address
 * 
 * Usage:
 *   npx hardhat run scripts/grant-sync-role.js --network <network>
 * 
 * Environment variables:
 * - TOKEN_SALE_ADDRESS: Address of the TokenSaleLedger contract
 * - SYNC_MANAGER_ADDRESS: Address to grant SYNC_ROLE to
 */

async function main() {
    const [signer] = await ethers.getSigners();
    console.log("\n==========================================");
    console.log("Grant SYNC_ROLE");
    console.log("==========================================\n");
    console.log(`Network: ${network.name}`);
    console.log(`Admin: ${signer.address}\n`);

    const tokenSaleAddress = process.env.TOKEN_SALE_ADDRESS;
    if (!tokenSaleAddress) {
        throw new Error("TOKEN_SALE_ADDRESS environment variable not set");
    }

    if (!ethers.utils.isAddress(tokenSaleAddress)) {
        throw new Error(`Invalid TOKEN_SALE_ADDRESS: ${tokenSaleAddress}`);
    }

    const syncManagerAddress = process.env.SYNC_MANAGER_ADDRESS;
    if (!syncManagerAddress) {
        throw new Error("SYNC_MANAGER_ADDRESS environment variable not set");
    }

    if (!ethers.utils.isAddress(syncManagerAddress)) {
        throw new Error(`Invalid SYNC_MANAGER_ADDRESS: ${syncManagerAddress}`);
    }

    const TokenSaleLedger = await ethers.getContractFactory("TokenSaleLedger");
    const tokenSale = TokenSaleLedger.attach(tokenSaleAddress);

    console.log(`TokenSaleLedger: ${tokenSale.address}`);
    console.log(`Sync Manager: ${syncManagerAddress}\n`);

    const SYNC_ROLE = await tokenSale.SYNC_ROLE();
    const ADMIN_ROLE = await tokenSale.ADMIN_ROLE();
    const DEFAULT_ADMIN_ROLE = await tokenSale.DEFAULT_ADMIN_ROLE();

    const hasAdminRole = await tokenSale.hasRole(ADMIN_ROLE, signer.address);
    const hasDefaultAdminRole = await tokenSale.hasRole(DEFAULT_ADMIN_ROLE, signer.address);

    if (!hasAdminRole && !hasDefaultAdminRole) {
        throw new Error(
            `Signer ${signer.address} does not have ADMIN_ROLE or DEFAULT_ADMIN_ROLE. Cannot grant roles.`
        );
    }

    const alreadyHasRole = await tokenSale.hasRole(SYNC_ROLE, syncManagerAddress);
    if (alreadyHasRole) {
        console.log(`✅ ${syncManagerAddress} already has SYNC_ROLE\n`);
        return;
    }

    console.log(`🔄 Granting SYNC_ROLE to ${syncManagerAddress}...`);

    try {
        const tx = await tokenSale.grantRole(SYNC_ROLE, syncManagerAddress);
        console.log(`Transaction: ${tx.hash}`);
        const receipt = await tx.wait();
        console.log(`✅ SYNC_ROLE granted (Gas used: ${receipt.gasUsed.toString()})\n`);
    } catch (error) {
        throw new Error(`Failed to grant SYNC_ROLE: ${error.message}`);
    }

    const hasRole = await tokenSale.hasRole(SYNC_ROLE, syncManagerAddress);
    console.log("==========================================");
    console.log(`✅ Verification: ${hasRole ? "Role granted successfully" : "Failed to grant role"}`);
    console.log("==========================================\n");
}

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error(error);
        process.exit(1);
    });
