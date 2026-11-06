export async function redeemPaidPurchaseLink(
  token:string,
  request:(path:string,method?:string,data?:unknown)=>Promise<unknown>,
):Promise<void>{
  // GET /me initializes the anonymous browser cookie required by the POST guard.
  await request('me');
  await request('digital/purchase-claims/redeem','POST',{token});
}
