import type { Request, Response } from "express";
import type { Pool } from "pg";
import { assertUserOutgoingAllowed } from "./founder-wallet-lock";
import { verifiedPosting } from "./monetary-policy";
import { includeBundleReceipt, ownedMonetaryReceipts } from "./monetary-verification";
import { bundleValuation, decimalUnits8 } from "./bundle-valuation";
import { includeAdapterPublicReceipt, recoverAdapterPublicReceipt } from "./adapter-public-finance";

/** A debit boundary, not an authentication or URL-policy substitute. */
export function createSpectralBundleHandler(pool: Pick<Pool,"query">) {
  return async (req: Request, res: Response) => {
    try {
      if (!req.user?.id) return res.status(401).json({error:"Sign-in required"});
      const userId=req.user.id;
      res.setHeader("Cache-Control","no-store");
      const requestId=req.get("Idempotency-Key") ?? req.body?.idempotencyKey;
      if (typeof requestId!=="string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId) ||
        (req.body?.idempotencyKey!==undefined && req.body.idempotencyKey!==requestId)) {
        // No valid recovery identity exists on this path; retain the early
        // debit-boundary refusal for held callers without loading any writer.
        await assertUserOutgoingAllowed(userId,pool);
        return res.status(400).json({error:"A stable UUID Idempotency-Key is required for bundle retries"});
      }
      if (!req.body || Object.keys(req.body).some(key=>!["nxtAmount","runesAmount","satsAmount","idempotencyKey","confirmPublic"].includes(key))) {
        return res.status(400).json({error:"Only NXT-only bundle amounts and the intent key are supported"});
      }
      const {db}=await import("./db");
      const {spectralBundles,wallets,wnusdPositions,wnusdTransactions,transactions,auditLogs}=await import("@shared/schema");
      const {eq,and,sql}=await import("drizzle-orm");
      const {randomUUID}=await import("node:crypto");
      // Do not truncate fractional unsupported assets to zero or accept numeric prefixes.
      const amounts=[req.body?.nxtAmount ?? 0,req.body?.runesAmount ?? 0,req.body?.satsAmount ?? 0];
      if (!amounts.every(value=>(typeof value==="string" || typeof value==="number") &&
        /^\d+(\.\d{1,8})?$/.test(String(value)) && Number.isFinite(Number(value)))) {
        return res.status(400).json({error:"Amounts must be non-negative decimals with at most 8 decimal places"});
      }
      const [nxtAmount,runesAmount,satsAmount]=amounts.map(Number);
      if (runesAmount!==0 || satsAmount!==0) return res.status(422).json({
        code:"UNSUPPORTED_BUNDLE_COLLATERAL",
        error:"Sats and Rune collateral are unavailable: no supported custody/debit evidence exists. Set both amounts to zero and use NXT only.",
      });
      if (nxtAmount<=0 || nxtAmount>999_999_999_999) return res.status(400).json({error:"Enter a positive NXT amount within the wallet limit"});
      const nxtDebit=String(amounts[0]);
      // Bind the exact decimal value without IEEE-754 rounding. Equivalent
      // decimal spellings identify the same NXT-only payload.
      const [whole,fraction=""]=nxtDebit.split(".");
      const payload={nxtUnits:(BigInt(whole)*100_000_000n+BigInt(fraction.padEnd(8,"0"))).toString(),runesAmount:0,satsAmount:0};
      const recover=async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0])=>{
        // All intents for this account serialize on the existing user row.
        // The committed receipt and debit share this transaction and lock.
        await tx.execute(sql`SELECT id FROM users WHERE id=${userId} FOR UPDATE`);
        // Run the shared lock policy on this transaction's connection. Asking
        // the pool for another connection while callers queue on the user row
        // can exhaust the pool and stall every identical-intent request.
        const lockQueries={
          query: (text: string, values: unknown[]=[])=>tx.execute(sql.join(
            text.split(/(\$\d+)/).map(part=>/^\$\d+$/.test(part)
              ? sql`${values[Number(part.slice(1))-1]}` : sql.raw(part)),sql``)),
        } as Pick<Pool,"query">;
        const [prior]=await tx.select().from(auditLogs).where(and(
          eq(auditLogs.userId,userId),
          // Fixed action literal lets even generic prepared plans prove the
          // partial-index predicate. Account and intent remain bound values.
          sql`${auditLogs.action} = 'spectral_bundle_nxt_posted'`,
          sql`${auditLogs.details}->>'requestId' = ${requestId}`,
        ));
        if (prior) {
          const details=prior.details as any;
          if (details.payload?.nxtUnits!==payload.nxtUnits ||
            details.payload?.runesAmount!==0 || details.payload?.satsAmount!==0) {
            throw Object.assign(new Error("This intent key was already used for a different bundle payload"),{status:409});
          }
          if (!details.response) throw new Error("Committed intent receipt is incomplete");
          if (details.response.verification) {
            const verified=await ownedMonetaryReceipts(tx,userId,details.response.receiptId);
            const proof=details.response.verification;
            if(verified.length!==1 || verified[0].inclusion!=="verified" ||
              proof.receiptId!==verified[0].receiptId || proof.blockNumber!==verified[0].blockNumber ||
              proof.commitment!==verified[0].commitment) {
              throw new Error("Committed monetary evidence requires reconciliation");
            }
          }
          const publicEvidence=await recoverAdapterPublicReceipt(tx,userId,details.receiptId,details.confirmPublic===true);
          return {...details.response,...(publicEvidence?{publicEvidence}:{})};
        }
        // Read-only recovery precedes all spending restrictions. A later hold
        // cannot hide a committed result or require a fresh financial intent.
        if(req.body.confirmPublic!==true)throw Object.assign(new Error("Explicit public address disclosure consent is required for a new bundle"),{status:400});
        await assertUserOutgoingAllowed(userId,lockQueries);
        const [walletState]=await tx.select().from(wallets).where(eq(wallets.userId,userId)).for("update");
        if (!walletState || Number(walletState.lockedBalance)!==0) {
          throw Object.assign(new Error("Missing wallet or locked NXT"),{status:400});
        }
        return null;
      };
      const committed=await db.transaction(recover);
      if (committed) return res.json(committed);
      // Do not hold account locks across a network lookup. The posting
      // transaction repeats recovery and authority checks after the lookup.
      let btcUsd=0;
      try {
        const pr=await fetch("https://mempool.space/api/v1/prices",{signal:AbortSignal.timeout(7_000)});
        if (pr.ok) {const pd=await pr.json() as any;btcUsd=pd.USD;}
      } catch {}
      if (typeof btcUsd!=="number" || !Number.isFinite(btcUsd) || btcUsd<=0) {
        throw new Error("A valid BTC price is unavailable");
      }
      const quote=bundleValuation(BigInt(payload.nxtUnits),btcUsd);
      const totalSatsEq=quote.satsEquivalent,colRatio=1.5;
      if (decimalUnits8(quote.issuance)<100n) throw Object.assign(new Error("Bundle value too small to mint WNUSD"),{status:400});
      const user=req.user!;
      const psiChannel=`Ψ(${(user as any).spectralWdm ?? 0},${(user as any).spectralOam ?? 0},${(user as any).spectralPol ?? "H"})`;
      const result=await verifiedPosting(() => db.transaction(async tx=>{
        const committed=await recover(tx);
        if (committed) return committed;
        // recover() rechecked authority under the account row lock. Database
        // triggers also reject direct writes that bypass this handler.
        const [wallet]=await tx.update(wallets)
          .set({balance:sql`${wallets.balance} - ${nxtDebit}::numeric`,updatedAt:new Date()})
          .where(and(eq(wallets.userId,userId),sql`${wallets.balance} >= ${nxtDebit}::numeric`,
            sql`${wallets.lockedBalance} = 0`)).returning();
        if (!wallet) throw Object.assign(new Error("Insufficient spendable NXT, missing wallet, or locked NXT. Reduce the amount or resolve the wallet restriction."),{status:400});
        const bundleId=randomUUID(),posId=randomUUID();
        const [created]=await tx.insert(spectralBundles).values({
          id:bundleId,userId,nxtLocked:nxtDebit,runesLocked:0,satsLocked:0,
          totalSatsEq,totalUsdValue:quote.usd,wnusdMinted:quote.issuance,
          colRatioPct:(colRatio*100).toFixed(2),btcUsdAtMint:quote.btcUsd,psiChannel,status:"active",
        }).returning();
        await tx.insert(wnusdPositions).values({
          // Actual sats custody is zero; the NXT valuation belongs only to the
          // bundle and linked receipt, never the sats-returnable principal.
          id:posId,userId,collateralSats:0,nxtFeeSent:"0",wnusdMinted:quote.issuance,
          colRatioPct:(colRatio*100).toFixed(2),btcUsdAtMint:quote.btcUsd,status:"active",
        });
        await tx.insert(wnusdTransactions).values({
          id:randomUUID(),userId,positionId:posId,type:"bundle_mint",satsDelta:0,
          wnusdDelta:quote.issuance,nxtFee:"0",colRatioPct:(colRatio*100).toFixed(2),btcUsdAtTime:quote.btcUsd,
        });
        const receiptId=randomUUID();
        await tx.insert(transactions).values({
          id:receiptId,fromWalletId:wallet.id,amount:nxtDebit,fee:"0",
          type:"spectral_bundle_collateral",status:"confirmed",confirmedAt:new Date(),
          metadata:{bundleId,positionId:posId,asset:"NXT",custody:"internal_wallet_debit",satsDebited:"0",runesDebited:"0"},
        });
        // Store the JSON wire representation, including the exact linked IDs,
        // so replay does not depend on mutable rows, current price or rounding.
        const response=JSON.parse(JSON.stringify({
          ok:true,requestId,bundle:created,positionId:posId,receiptId,
          wnusdMinted:quote.issuanceDisplay,psiChannel,
        }));
        const bundleAuditId=randomUUID();
        const details={requestId,payload,response,confirmPublic:true,positionId:posId,receiptId,nxtDebited:nxtDebit,balanceAfter:wallet.balance,
          satsDebited:"0",runesDebited:"0",totalSatsEq,valuationOnly:true,
          valuationQuote:{btcUsdUnits8:quote.priceUnits,rounding:quote.rounding}};
        await tx.insert(auditLogs).values({
          id:bundleAuditId,
          userId,action:"spectral_bundle_nxt_posted",resource:"spectral_bundle",resourceId:bundleId,
          details,status:"success",
        });
        response.verification=await includeBundleReceipt(tx,{receiptId,userId,requestId,amountUnits:payload.nxtUnits});
        await tx.update(auditLogs).set({details}).where(eq(auditLogs.id,bundleAuditId));
        const publicEvidence=await includeAdapterPublicReceipt(tx,userId,receiptId);
        return {...response,publicEvidence};
      }));
      // Never report success before the debit/position transaction commits.
      return res.json(result);
    } catch (error:any) {
      if (error.status===423 || error.message==="FOUNDER_WALLET_LOCKED") {
        return res.status(423).json({error:"This wallet is locked by Nexus",code:"FOUNDER_WALLET_LOCKED"});
      }
      if (error.status===400 || error.status===409) return res.status(error.status).json({error:error.message});
      return res.status(503).json({outcome:"unknown",error:"Bundle creation was not confirmed. Retry the same intent key and amounts to recover any committed result; do not submit a new intent."});
    }
  };
}
