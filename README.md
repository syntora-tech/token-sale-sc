# TokenSaleLedger

> A two-tier token sale contract (private whitelist + public) with coupons, multi-token payments and cross-chain purchase sync. Built for teams that run a token sale on several EVM chains and need one source of truth for caps and limits.

[![CI](https://github.com/syntora-tech/token-sale-sc/actions/workflows/ci.yml/badge.svg)](https://github.com/syntora-tech/token-sale-sc/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## See it on testnet

The contract runs on two testnets with the same config, so you can check real purchases without cloning anything (deployed from an earlier revision of this repo; the ABI matches the current source):

| Network | Contract | Real transactions |
| --- | --- | --- |
| Sepolia | [`0x1300…47B8`](https://sepolia.etherscan.io/address/0x13002F328e9aBDd9d09E0072e67564eA88c747B8) | whitelist purchase paid with 1,000 test USDC: [`0xbd33…b319`](https://sepolia.etherscan.io/tx/0xbd331036e1b4941cf016a433a4c8b54ae63e484776381b13809ef4924016b319) · purchase with a coupon: [`0x087d…2d4e`](https://sepolia.etherscan.io/tx/0x087d6d03ebe3bb5d32f62cf7a387a3e9681d13f36bfe4a8de21e87fcd0982d4e) · config freeze: [`0x0ccf…e608`](https://sepolia.etherscan.io/tx/0x0ccf02f37e1ddaea6d846d0c5cad69f81caaa1a83968dfe5925fb96ede9be608) |
| BSC testnet | [`0x6b03…3134`](https://testnet.bscscan.com/address/0x6b03e7ECD0a01837ca13C64b568A4e0b9D253134) | whitelist purchase paid in BNB: [`0x29e9…159e`](https://testnet.bscscan.com/tx/0x29e9829265cb64c01769c15658fbfab6e9b6e742ff8a1697436daa8d3039159e) · coupon claim: [`0xdd51…7cac`](https://testnet.bscscan.com/tx/0xdd51395d614e50335ece9a0e981a107a5f0f711e2aa775316889d421685a7cac) |

## Why this case

Token sales are where small contract mistakes cost real money: a rounding error lets buyers underpay, a missing cap lets one wallet take the round, and a second chain quietly doubles the allocation. This repo shows how we handle exactly those edges, with tests for each.

## What client problem this proves

You are launching a token and want to sell it on more than one EVM chain, in several payment tokens, with a private round for a whitelist and a public round – and you need caps and per-wallet limits to hold across all of it. This is the core of that contract, tested and deployed to testnets; we adapt it to your tokenomics, vesting and chains.

## The problem

A token sale rarely lives on one chain. Buyers want to pay in ETH, USDC or USDT on the network they already use, the team needs a private round for a whitelist (with discount coupons for early supporters) next to a public round, and the hard cap and per-wallet limits must hold across all of it. Off-the-shelf crowdsale templates cover one chain, one tier and one payment token.

## The approach

- **Two concurrent tiers.** `PrivateSale` (Merkle whitelist, optional coupons) and `PublicSale` each have their own time window, allocation cap and per-user limit, and can be active at the same time. A global hard cap sits on top.
- **Merkle proofs, not on-chain lists.** Whitelist and coupon eligibility are verified with Merkle proofs, so adding 10 000 addresses costs one transaction (`scripts/generate-merkle-roots.js`).
- **Any payment token, correct rounding.** Native coin and ERC-20 payments with per-token, per-tier prices. Costs are rounded up (`calculateCostCeil`) and token decimals (6 or 18) are normalised, so no buyer underpays by a rounding error.
- **Buy by amount or by budget.** `buyPublic(amount)` for "I want N tokens", `buyPublicWithPayment(amountToSpend)` for "I want to spend 500 USDC".
- **Cross-chain sync.** A `SYNC_ROLE` relayer mirrors purchases and coupon redemptions from other chains (`syncPurchase`, `syncCouponRedemption`), so limits and caps are shared across networks. See [scripts/README-sync.md](scripts/README-sync.md).
- **Config freeze.** Once the sale is live, `freezeConfig()` locks treasury, Merkle roots and tier setup. A separate `PRICE_MANAGER_ROLE` can still adjust prices, nothing else.
- **Defence in depth.** OpenZeppelin `AccessControl`, `Pausable`, `ReentrancyGuard` and `SafeERC20`; admin withdrawals go to the treasury only.

```mermaid
flowchart LR
  B[Buyer] -->|ETH / USDC / USDT + Merkle proof| S[TokenSaleLedger<br/>chain A]
  S -->|Purchase events| R[Sync relayer]
  R -->|syncPurchase| S2[TokenSaleLedger<br/>chain B]
  S -->|funds| T[Treasury]
```

## Example

```solidity
// Public round: "I want to spend 500 USDC" – the contract rounds the token amount down
// and the cost up, sends the payment to the treasury and records the purchase.
sale.buyPublicWithPayment(500e6, USDC);

// Private round with a Merkle proof from scripts/generate-merkle-roots.js
sale.buyPrivate(10_000e18, address(0) /* native coin */, proof);
```

Each purchase emits `TokensPurchased` (or `TokensPurchasedWithCoupon`) with buyer, amount, payment token, price and tier; the sync relayer reads these events and calls `syncPurchase` on the other chains.

## Quick start

```bash
npm ci
npx hardhat test          # 106 tests
REPORT_GAS=true npx hardhat test
npx hardhat coverage
```

Deploy to a network (configure `.env` from `.env.example` first): see [docs/deploy.md](docs/deploy.md).

## Tests & quality

- 106 Hardhat tests covering tier windows and concurrency, whitelist and coupon flows, ERC-20 payments with 6 and 18 decimals, rounding, hard cap, pausing, access control, config freeze and cross-chain sync.
- CI runs the full test suite on every push and pull request.
- **Security status:** reference implementation, not audited. Before mainnet use, run an independent audit and review the trust assumptions below.
- **Trust assumptions:** `ADMIN_ROLE` can pause the sale and change config until it is frozen; `SYNC_ROLE` is trusted to relay only real purchases from other chains.

## Known limitations

- **A ledger, not a distributor.** The contract records who bought how much; it does not mint, distribute or vest the sold token. Claims and vesting are a separate contract or an off-chain step.
- **The sync relayer is trusted.** Cross-chain sync is a role-gated call, not a bridge or a messaging protocol with proofs. A compromised `SYNC_ROLE` key can write fake purchases, and between a purchase and its sync the other chains do not see it yet, so a race near the cap can oversell slightly.
- **Prices are set by a role, not an oracle.** Fine for fixed-price rounds; for prices pegged to a volatile asset you need an oracle and slippage checks.
- **Standard ERC-20 only.** Fee-on-transfer and rebasing payment tokens are not supported.
- **No soft cap or refunds.** Funds go straight to the treasury on every purchase.
- **Not audited.** Covered by tests, not by an independent security audit.

## Stack

Solidity 0.8.30 · OpenZeppelin · Hardhat · hardhat-deploy · ethers · merkletreejs

## Use it in your product

This is a reference implementation by [SyntoraTech](https://www.syntora.tech/). We design, build and secure token sales, DeFi and fintech products for Web3 teams and agencies. [Get in touch](https://www.syntora.tech/) · [Clutch](https://clutch.co/profile/syntoratech) · [LinkedIn](https://www.linkedin.com/company/syntora-tech)

## License

[MIT](LICENSE)
