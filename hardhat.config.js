require("@nomiclabs/hardhat-ethers");
require("@nomiclabs/hardhat-etherscan");
require("@openzeppelin/hardhat-upgrades");

require("hardhat-deploy");
require("hardhat-deploy-ethers");
require("hardhat-gas-reporter");
require("hardhat/config");

// Load .env file if it exists (won't throw if missing)
require("dotenv").config({ path: ".env" });
require("solidity-coverage");

const namedAccounts = require("./utils/accounts");

module.exports = {
	solidity: {
		compilers: [
			{
				version: "0.8.30",
				settings: {
					optimizer: {
						enabled: true,
						runs: 200,
					},
					viaIR: true,
				},
			},
		],
	},
	networks: {
		//Sepolia Testnet
		dev: {
			url: "https://gateway.tenderly.co/public/sepolia",
			accounts: process.env.PRIVATE_KEY_OWNER_DEV
				? [process.env.PRIVATE_KEY_OWNER_DEV]
				: [],
			chainId: 11155111,
		},
		//BSC Testnet
		dev2: {
			url: "https://bnb-testnet.api.onfinality.io/public",
			accounts: process.env.PRIVATE_KEY_OWNER_DEV
				? [process.env.PRIVATE_KEY_OWNER_DEV]
				: [],
			chainId: 97,
		},
		//Hyper Mainnet
		mainnet: {
			url: "https://rpc.hypurrscan.io",
			accounts: process.env.PRIVATE_KEY_OWNER_MAINNET
				? [process.env.PRIVATE_KEY_OWNER_MAINNET]
				: [],
			chainId: 998,
		},

		localhost: {
			live: false,
			saveDeployments: true,
			tags: ["TokenSaleLedger"],
			saveDeployments: true,
			deploy: ["/01_deploy_token_sale.js"],
		},
	},
	paths: {
		deploy: "deploy",
		deployments: "deployments",
		imports: "imports",
	},
	namedAccounts: namedAccounts,
	external: {
		contracts: [
			{
				artifacts: "node_modules/@openzeppelin/contracts/build/contracts",
			},
		],
	},
	gasReporter: {
		enabled: process.env.REPORT_GAS !== undefined,
		currency: "USD",
		gasPrice: 25, // Avalanche C-Chain average gas price in gwei
		outputFile: "gas-report.txt",
		noColors: false,
		coinmarketcap: process.env.COINMARKETCAP_API_KEY,
		token: "AVAX",
		gasPriceApi:
			"https://api.snowtrace.io/api?module=proxy&action=eth_gasPrice",
		showTimeSpent: true,
		showMethodSig: true,
		excludeContracts: [], // Exclude contracts from report if needed
	},
};
