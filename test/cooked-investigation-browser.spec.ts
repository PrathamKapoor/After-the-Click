import { expect, test } from '@playwright/test';

const runId = process.env.COOKED_INVESTIGATION_RUN_ID;

test('real Cooked evidence supports costed investigation and local wording approval', async ({page},info)=>{
  test.skip(!runId, 'Requires a disposable copy of a real reviewed Cooked run');
  test.setTimeout(75_000);
  await page.setViewportSize({width:1366,height:768});
  await page.goto('/');
  await page.getByRole('button',{name:'Run the demo',exact:true}).click();
  await page.getByRole('button',{name:'Cooked',exact:true}).click();
  const savedRuns = await (await page.request.get('/cooked/runs')).json();
  const index = savedRuns.runs.findIndex((run:{id:string})=>run.id===runId);
  expect(index).toBeGreaterThanOrEqual(0);
  await page.getByRole('button',{name:/Saved comparison/}).nth(index).click();
  await expect(page.locator('#cooked-result h2')).toHaveText('Regression');

  const investigation = page.locator('#cooked-investigation');
  const investigationResult = page.locator('#cooked-investigation-output');
  const begin = investigation.getByRole('button',{name:'Start investigation'});
  const budget = investigation.getByRole('spinbutton',{name:'Investigation budget'});
  const initial = investigation.getByRole('combobox',{name:'Starting evidence'});
  await investigation.getByText('Investigate the release finding',{exact:true}).click();
  const saved=investigation.getByRole('combobox',{name:'Saved investigations'}).getByRole('option');
  const priorInvestigations=await saved.count();
  await expect(initial).toHaveValue('http-only');
  await budget.fill('0');
  await begin.click();
  await expect(investigationResult).toContainText('Actual cost 0 of 0');
  await expect(investigationResult.getByRole('heading')).toHaveText('Unresolved comparison');
  await expect(investigationResult.locator('.kind-observation')).toHaveCount(0);

  await budget.fill('10');
  await begin.click();
  await expect(investigationResult.getByRole('heading')).toHaveText('Regression',{timeout:25_000});
  await expect(investigationResult.locator('.kind-plan').first()).toBeVisible();
  await expect(investigationResult.locator('.kind-observation').first()).toBeVisible();
  await expect(investigationResult.locator('.stop-state')).toContainText('complete',{timeout:25_000});
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:info.outputPath('cooked-investigation.png'),fullPage:true});

  await initial.selectOption('current');
  await begin.click();
  await expect(investigationResult).toContainText('Actual cost 0 of 10');
  await expect(investigationResult.getByRole('heading')).toHaveText('Regression');
  await expect(investigationResult.locator('.kind-observation')).toHaveCount(0);
  await expect(saved).toHaveCount(priorInvestigations+3);

  await page.getByText('Draft guidance for review',{exact:true}).click();
  const wording = page.getByRole('region',{name:'End user wording'});
  const approve = wording.getByRole('button',{name:'Approve locally'});
  const revised = 'Check your pickup status with support before submitting another request.';
  await wording.getByRole('textbox',{name:'Proposed wording'}).fill(revised);
  await expect(approve).toBeDisabled();
  await wording.getByRole('button',{name:'Save draft'}).click();
  await expect(wording.getByRole('status')).toHaveText('Saved for local approval');
  await approve.click();
  await expect(wording.getByRole('status')).toHaveText('Approved locally');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:info.outputPath('cooked-approved-mobile.png'),fullPage:true});

  await page.getByRole('button',{name:'Re-evaluate without readback'}).click();
  await expect(page.locator('#cooked-result h2')).toHaveText('Unresolved comparison');
  await page.getByText('Draft guidance for review',{exact:true}).click();
  await expect(wording.getByRole('textbox',{name:'Proposed wording'})).toHaveValue(revised);
  await expect(wording.getByRole('status')).not.toHaveText(/Approved locally|Draft not saved/);
  await expect(wording.getByRole('status')).not.toBeEmpty();
  await expect(approve).toBeDisabled();
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:info.outputPath('cooked-approval-invalidated.png'),fullPage:true});
});
