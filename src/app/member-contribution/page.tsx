export default function MemberContributionPage(){
  const portal=process.env.PARTICIPATION_APP_URL||'https://participation.raidguild.org';
  return <main style={{maxWidth:720,margin:'5rem auto',padding:'0 1.5rem'}}>
    <p>RaidGuild</p>
    <h1>Member monthly contribution</h1>
    <p>Existing RaidGuild DAO members can contribute $20–$200 for a UTC calendar month. Checkout is one-time, not an automatically renewing subscription.</p>
    <p>A contribution does not purchase Guild membership or automatically issue RG shares. Any discounted-share proposal requires independent review and DAO governance.</p>
    <a href={portal}>Continue through the Participation portal</a>
  </main>;
}
