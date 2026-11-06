import { describe, expect, it } from 'vitest';
import { LatestRequest } from '../src/app/latest-request';

describe('product and quote request ordering', () => {
  it('ignores an older response even when its transport completes after abort', async () => {
    const guard=new LatestRequest();
    const old=guard.begin();
    let finishOld!: (value:string)=>void;
    const slow=new Promise<string>(resolve=>{finishOld=resolve});
    const newer=guard.begin();
    const rendered:string[]=[];
    const oldResponse=slow.then(value=>{if(old.isCurrent())rendered.push(value)});
    if(newer.isCurrent())rendered.push('new product / new quote');
    finishOld('old product / old quote');
    await oldResponse;
    expect(old.signal.aborted).toBe(true);
    expect(rendered).toEqual(['new product / new quote']);
    guard.cancel();
    expect(newer.isCurrent()).toBe(false);
  });
});
