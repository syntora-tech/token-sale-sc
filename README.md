# TokenSaleLedger

> A two-tier token sale contract (private whitelist + public) with coupons, multi-token payments and cross-chain purchase sync. Built for teams that run a token sale on several EVM chains and need one source of truth for caps and limits.

[![CI](https://github.com/syntora-tech/token-sale-sc/actions/workflows/ci.yml/badge.svg)](https://github.com/syntora-tech/token-sale-sc/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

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

## Stack

Solidity 0.8.30 · OpenZeppelin · Hardhat · hardhat-deploy · ethers · merkletreejs

## Use it in your product

This is a reference implementation by [SyntoraTech](https://www.syntora.tech/). We design, build and secure token sales, DeFi and fintech products for Web3 teams and agencies. [Get in touch](https://www.syntora.tech/) · [Clutch](https://clutch.co/profile/syntoratech) · [LinkedIn](https://www.linkedin.com/company/syntora-tech)

## License

[MIT](LICENSE)
