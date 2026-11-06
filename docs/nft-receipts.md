# Optional collectible receipts — Sepolia setup

One optional ERC-721 per paid single-item checkout. No free-claim mints, no wallet connection, no burns or product/refund/airdrop rights. Mainnet sending is intentionally unsupported until a separate live-order activation. Metadata JSON and a branded SVG fallback are stored in tokenURI on chain. The full framed product PNG is archived on the Commerce volume and served over HTTPS; its availability depends on that service. Actual product pixels are not stored on chain. No personal data, order numbers, prices or refund state are public.

## Prepare outside this chat

Use a dedicated minting EOA funded with **Sepolia ETH**, plus a distinct external administrator address (a controlled wallet/multisig). The app must not hold the administrator key. Never paste keys into chat or a command argument. The deployer can be the minter EOA while assigning the administrator role to the separate admin address.

### 1. Create the minting account and private key

Run this yourself in a private terminal, outside this chat:

```bash
cast wallet new
```

This prints a newly generated Ethereum address and its private key. Save both in your password manager or another secure location. Do not paste the private key into chat, commit it, or put it in a command argument. Use the printed address as `NFT_MINTER_ADDRESS` below.

If you prefer an encrypted local keystore instead:

```bash
mkdir -p ~/.foundry/keystores
cast wallet new ~/.foundry/keystores raidguild-commerce-minter
```

Choose a strong keystore password when prompted and save it securely. When the later deployment/Railway steps need the raw private key, you can reveal it in your private terminal with:

```bash
cast wallet decrypt-keystore raidguild-commerce-minter
```

That command prompts for the keystore password and displays the key locally. Do not run either key-generating or key-revealing command through this chat.

### 2. Fund it and choose the administrator

Send **Sepolia test ETH** to the new minter address using a Sepolia faucet or another Sepolia wallet. Mainnet ETH does not fund the Sepolia balance. The minter can also pay for the initial contract deployment, so its Sepolia balance must cover deployment plus later mints.

Choose a **different**, externally controlled wallet or multisig address for `NFT_ADMIN_ADDRESS`. Its private key stays outside the app. If using the minter as the deployer, enter the same newly generated minter private key at the later hidden deployer-key prompt; the contract still assigns administration to the separate admin address.

The app and deployment script default to the public Sepolia RPC `https://ethereum-sepolia-rpc.publicnode.com`; no RPC account or API key is required. Set `NFT_RPC_URL` only to override it. Public RPC availability and rate limits can delay minting; retries preserve the same signed transaction.

### 3. Compile and deploy the receipt contract

From the repository in Bash, user-run only:

```bash
cd /home/dekanjbrown/Projects/raidguild/raidguild-commerce
pnpm nft:compile
read -rp 'External admin address: ' NFT_ADMIN_ADDRESS
export NFT_ADMIN_ADDRESS
read -rp 'Dedicated minter address: ' NFT_MINTER_ADDRESS
export NFT_MINTER_ADDRESS
read -rsp 'Deployer private key (hidden): ' NFT_DEPLOYER_PRIVATE_KEY; echo
export NFT_DEPLOYER_PRIVATE_KEY
pnpm nft:deploy:sepolia
unset NFT_DEPLOYER_PRIVATE_KEY
```

This script verifies Sepolia, shows estimated deployment gas and asks you to type `DEPLOY SEPOLIA` before broadcasting. It prints the deployed contract address. Keep it. If deployment times out, inspect the printed transaction before attempting another deployment.

### 4. Configure Railway

Configure the existing Railway service with non-secret values (replace the contract address):

```bash
railway variable set --service raidguild-commerce --skip-deploys \
  ENABLE_NFT_RECEIPTS=true NFT_CHAIN_ID=11155111 \
  NFT_CONTRACT_ADDRESS=0xREPLACE_WITH_DEPLOYED_CONTRACT \
  NFT_PUBLIC_ORIGIN=https://raidguild-commerce-production.up.railway.app \
  NFT_ASSET_DIR=/data/collectibles NFT_CONFIRMATIONS=3 \
  NFT_MAX_GAS=4000000 NFT_MAX_FEE_PER_GAS_GWEI=10
read -rsp 'Dedicated minter private key (hidden): ' NFT_MINTER_PRIVATE_KEY; echo
printf '%s' "$NFT_MINTER_PRIVATE_KEY" | railway variable set --stdin NFT_MINTER_PRIVATE_KEY --service raidguild-commerce --skip-deploys
unset NFT_MINTER_PRIVATE_KEY
railway redeploy --service raidguild-commerce --yes
```

A private RPC override is optional. If needed, set it without placing any provider API key in command history:

```bash
read -rsp 'RPC override URL (hidden): ' NFT_RPC_URL; echo
printf '%s' "$NFT_RPC_URL" | railway variable set --stdin NFT_RPC_URL --service raidguild-commerce --skip-deploys
unset NFT_RPC_URL
```

The key is passed through stdin, not shell history or process arguments. Use Railway's dashboard to **seal** the key/RPC variables after setting them; CLI stdin does not itself seal a variable. Do not use NEXT_PUBLIC_ names. Only the minter key belongs in the app, never the admin/deployer key. Gas-price caps delay minting without blocking purchases. Maintain only a small minting gas balance and revoke MINTER_ROLE externally if necessary.

## Verify

Opt in on a test checkout or add an address to an owned paid purchase at `/collectibles`. After Shopify reconciliation confirms a test payment, the worker archives artwork and signs/persists a transaction before broadcasting. The page reports setup-pending, queued, broadcast or confirmed honestly. Check Sepolia explorer after confirmation. Duplicate webhook/retries cannot mint a second receipt. Original anonymous-browser ownership remains usable after Portal sign-in; cross-device physical guest recovery is not implemented. Paid digital recovery proofs authorize only their exact purchase.

`railway ssh --service raidguild-commerce -- node_modules/.bin/tsx scripts/nft-receipts.ts inspect` reports sanitized state. `... nft-receipts.ts reconcile 0xPUBLIC_RECEIPT_ID` retries reconciliation/rebroadcast of existing non-reverted signed bytes only, after investigating an error. It never resets a receipt to create a different transaction. For a reviewed error before any signed transaction exists, `... nft-receipts.ts retry-unsigned 0xPUBLIC_RECEIPT_ID "operator reason"` safely requeues an unsigned intent and audits the reason. No fee replacement automation; reverted/conflicting issuance requires operator investigation.

## Bookkeeping and privacy

Finance overview and the Odyssy-only `/api/v1/finance/collectible-gas.csv` export show actual gasUsed, effectiveGasPrice and feeWei with chain/transaction evidence. Sepolia ETH is test data. No automatic USD conversion, settlement deduction, admin-fee change or creator split is introduced. Record any later real gas expense once through the existing evidenced cost workflow, using a consistent approved valuation source. Public metadata and the token do not report refunds; the private receipt-to-checkout mapping supports future private status queries without burns.

## Tests

`pnpm test` includes real local Anvil deployment, contract permissions/duplicates/transfers/receiver behavior, durable-worker timeout/rebroadcast/reorg recovery and privacy/ownership tests. It requires `anvil` on PATH; no funded public-chain wallet is used. `pnpm nft:compile` uses pinned solc 0.8.30 and OpenZeppelin Contracts 5.7.0. Regenerate committed artifacts whenever contract sources change. Runtime worker uses pinned viem; sharp renders archived artwork.
