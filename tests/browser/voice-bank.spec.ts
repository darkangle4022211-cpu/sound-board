import {test, expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
const library = JSON.parse(readFileSync(new URL('../../src/library.json', import.meta.url), 'utf8')) as {id:string;title:string}[];
import {energy} from './audio-probe';

test('all 36 female recordings reach the customer as digital audio', async ({browser}) => {
  test.setTimeout(180000);
  const operator = await browser.newContext({permissions:['microphone']});
  const customer = await browser.newContext({permissions:['microphone']});
  await customer.addInitScript(() => window.addEventListener('relay:remote-stream', (event:any) => {
    (window as any).__remoteStream = event.detail.stream;
  }));
  const op = await operator.newPage();
  const guest = await customer.newPage();
  try {
    await op.goto('/');
    await op.getByRole('button',{name:'New test call',exact:true}).click();
    await op.getByLabel('Your name').fill('Test Operator');
    await op.getByLabel('Email address').fill(`operator-${Date.now()}@example.com`);
    await op.getByLabel('Password',{exact:true}).fill('test-secure-password-2026');
    await op.getByRole('button',{name:'Create account',exact:true}).click();
    await expect(op.getByText('Test Operator',{exact:true})).toBeVisible();
    await op.getByRole('button',{name:'New test call',exact:true}).click();
    await op.getByLabel('Call name').fill('Complete female voice bank verification');
    await op.getByRole('button',{name:'Create room & get invitation'}).click();
    const invitation = op.getByLabel('Customer invitation link');
    await expect(invitation).toBeVisible();
    await guest.goto(await invitation.inputValue());
    await guest.getByRole('button',{name:'Join call',exact:true}).click();
    await expect(op.locator('.status-pill')).toHaveText('Connected');
    await expect(guest.locator('.guest-status')).toHaveText('Connected');
    expect(await energy(guest,300)).toBeLessThan(0.001);
    for (const clip of library) {
      // Start the receiving probe before clicking so one-word clips are measured too.
      const received = energy(guest,1400);
      await op.getByRole('button',{name:`Send ${clip.title}`,exact:true}).click();
      expect(await received,`${clip.id}: audible at customer`).toBeGreaterThan(0.003);
      await op.getByRole('button',{name:'Stop audio immediately',exact:true}).click();
      await guest.waitForTimeout(120);
    }
    await op.getByRole('button',{name:'End call',exact:true}).click();
  } finally {
    await operator.close();
    await customer.close();
  }
});
