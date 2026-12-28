import { expect, test } from '@playwright/test';

async function enter(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByRole('button',{name:'Workshop registration',exact:true}).click();
  await page.getByRole('button',{name:'Confirm interpretation',exact:true}).click();
  await expect(page.getByRole('button',{name:'Run comparison',exact:true})).toBeEnabled();
}

test('changing the selected release clears a previous result and approval controls', async ({page}) => {
  await enter(page);
  await page.getByRole('button',{name:'Run comparison',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Regression',exact:true})).toBeVisible();
  await page.locator('#candidate').selectOption('A');
  await expect(page.getByRole('heading',{name:'Inputs changed',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Regression',exact:true})).toHaveCount(0);
  await expect(page.getByRole('link',{name:'Export report',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Run comparison',exact:true}).click();
  await expect(page.getByRole('heading',{name:'No alert',exact:true})).toBeVisible();
});

test('late comparison response cannot overwrite changed scenario', async ({page}) => {
  await enter(page);
  let release!:()=>void;
  const hold = new Promise<void>(resolve => { release=resolve; });
  let captured!:()=>void;
  const started=new Promise<void>(resolve=>{captured=resolve;});
  await page.route('**/comparisons', async route=>{
    if(route.request().method()!=='POST')return route.continue();
    const response=await route.fetch();
    captured();
    await hold;
    await route.fulfill({response});
  });
  try{
    await page.getByRole('button',{name:'Run comparison',exact:true}).click();
    await started;
    await page.locator('#candidate').selectOption('A');
    await expect(page.getByRole('heading',{name:'Inputs changed',exact:true})).toBeVisible();
    release();
    await expect(page.getByRole('button',{name:'Run comparison',exact:true})).toBeEnabled();
    await expect(page.getByRole('heading',{name:'Regression',exact:true})).toHaveCount(0);
    await page.unroute('**/comparisons');
    await page.getByRole('button',{name:'Run comparison',exact:true}).click();
    await expect(page.getByRole('heading',{name:'No alert',exact:true})).toBeVisible();
  } finally { release(); }
});
