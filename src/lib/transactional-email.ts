type Message = {to:string;subject:string;text:string};
type EmailProvider = {send(message:Message):Promise<boolean>};

function emailProvider():EmailProvider|null {
  const provider=process.env.EMAIL_PROVIDER??'sendgrid';
  if(provider==='capture'){
    if(!['development','test'].includes(process.env.NODE_ENV??'')||process.env.RAILWAY_ENVIRONMENT_ID||process.env.COMMERCE_CHECKOUT_MODE!=='shopify_test')return null;
    // The private outbox already retains the message inputs. Do not log claim links.
    return {async send(){return true}};
  }
  if(provider!=='sendgrid')return null;
  const key=process.env.SENDGRID_API_KEY,from=process.env.COMMERCE_EMAIL_FROM;
  if(!key||!from)return null;
  return {async send(message){
    const response=await fetch('https://api.sendgrid.com/v3/mail/send',{
      method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
      body:JSON.stringify({personalizations:[{to:[{email:message.to}]}],from:{email:from},subject:message.subject,content:[{type:'text/plain',value:message.text}],tracking_settings:{click_tracking:{enable:false,enable_text:false},open_tracking:{enable:false}}}),
      signal:AbortSignal.timeout(8000),
    });
    return response.ok;
  }};
}

export function transactionalEmailReady():boolean{return emailProvider()!==null;}
export async function sendTransactionalEmail(message:Message):Promise<boolean>{
  try{return await emailProvider()?.send(message)??false;}catch{return false;}
}
