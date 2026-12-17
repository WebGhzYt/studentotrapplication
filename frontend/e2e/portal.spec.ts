import { APIRequestContext, expect, test } from '@playwright/test';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X8cAAAAASUVORK5CYII=',
  'base64'
);

async function createOtrReadyStudent(request: APIRequestContext, tag: string): Promise<{ email: string; password: string }> {
  const email = `e2e.${tag}.${Date.now()}.${Math.floor(Math.random() * 1000)}@demo.org`;
  const password = 'Password@123';
  const cleanName = 'Playwright Test Student';
  const reg = await request.post('/api/v1/auth/register', {
    data: { email, full_name: cleanName, password },
  });
  expect(reg.ok(), `Register failed: ${reg.status()} ${await reg.text()}`).toBeTruthy();
  const loginRes = await request.post('/api/v1/auth/login', {
    data: { email, password },
  });
  expect(loginRes.ok()).toBeTruthy();
  const token = (await loginRes.json()).access_token;
  const headers = { Authorization: `Bearer ${token}` };

  const masters = await (await request.get('/api/v1/masters/bootstrap')).json();
  const rj = masters.states.find((s: any) => s.code === 'RJ');
  const dist = masters.rajasthan_districts[0];
  const male = masters.genders.find((g: any) => g.code === 'MALE');

  const presign = await (
    await request.post('/api/v1/storage/presign-upload', {
      headers,
      data: { category: 'LIVE_PHOTO', filename: 'photo.png', mime_type: 'image/png' },
    })
  ).json();
  const parsedPut = new URL(presign.upload_url, 'http://127.0.0.1:6106');
  const putUrl = parsedPut.pathname + parsedPut.search;
  const uploaded = await (
    await request.put(putUrl, {
      data: TINY_PNG,
      headers: { 'Content-Type': 'image/png' },
    })
  ).json();

  const saveOtr = await request.put('/api/v1/otr/me', {
    headers,
    data: {
      domicile_type: 'RAJASTHAN',
      jan_aadhaar_id: '8492017463',
      jan_aadhaar_sync_mode: 'MOCK_DATA',
      id_doc_type: 'JAN_AADHAAR',
      id_doc_number: '8492017463',
      full_name: cleanName,
      father_name: 'Rajendra Student',
      mother_name: 'Sunita Student',
      dob: '2007-06-15',
      gender_id: male.id,
      category: 'GENERAL',
      mobile: '9829012345',
      photo_storage_key: uploaded.storage_key,
      address_line1: '101 Jaipur Road',
      state_id: rj.id,
      district_id: dist.id,
      pincode: '302001',
      bank_account_holder: cleanName,
      bank_name: 'State Bank of India',
      bank_ifsc: 'SBIN0001234',
      bank_account_number: '314001234567',
      initial_documents: [
        {
          doc_category: 'LIVE_PHOTO',
          file_name: 'photo.png',
          mime_type: 'image/png',
          file_size_bytes: uploaded.size_bytes,
          sha256_checksum: uploaded.sha256_checksum,
          storage_key: uploaded.storage_key,
        },
      ],
    },
  });
  expect(saveOtr.ok()).toBeTruthy();
  return { email, password };
}

test.describe('Student OTR Portal E2E (Playwright)', () => {
  test('landing page renders disclaimer, owner branding, notices, and login form', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('THIS PORTAL IS FOR LEARNING PURPOSES ONLY')).toBeVisible();
    await expect(page.getByText('AI Forward Software Engineer - Rohit Jain').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Notices & Circulars/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Live Form Dates/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Sign In/i })).toBeVisible();
  });

  test('student clicking Notices & Dates in left menu hides login/register form', async ({ page }) => {
    await page.goto('/login');
    await page.getByPlaceholder('Enter email').fill('student@demo.org');
    await page.getByPlaceholder('Enter password').fill('Student@123');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/student/);

    // Click Notices & Dates in the left sidebar
    await page.getByRole('link', { name: /Notices & Dates/i }).click();
    await expect(page).toHaveURL(/\/notices/);
    await expect(page.getByRole('button', { name: /Notices & Circulars/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Back to My Portal/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Sign In/i })).toHaveCount(0);
    await expect(page.getByText('New Student? Register')).toHaveCount(0);
  });

  test('student left menu switches cleanly across OTR Details, My Submitted Forms, and AI Form Helper', async ({ page }) => {
    await page.goto('/login');
    await page.getByPlaceholder('Enter email').fill('student@demo.org');
    await page.getByPlaceholder('Enter password').fill('Student@123');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/student/);

    await page.getByRole('link', { name: /OTR Details/i }).click();
    await expect(page).toHaveURL(/\/student\?view=otr/);
    await expect(page.getByText(/One-Time Registration \(OTR\) Master Profile/i)).toBeVisible();

    await page.getByRole('link', { name: /My Submitted Forms & Enrollment Number/i }).click();
    await expect(page).toHaveURL(/\/student\?view=applications/);
    await expect(page.getByRole('heading', { name: /My Forms & Applications/i })).toBeVisible();

    await page.getByRole('link', { name: /Smart Help Assistant/i }).click();
    await expect(page).toHaveURL(/\/student\?view=ai-helper/);
    await expect(page.getByRole('heading', { name: /Student Admission Chat Support/i })).toBeVisible();
  });

  test('student completes Quick Auto-Fill, sees Form Completion Progress, and confirms photo with AI check', async ({ page, request }) => {
    const email = `e2e.first.${Date.now()}@demo.org`;
    const reg = await request.post('/api/v1/auth/register', {
      data: { email, full_name: 'First Time Student', password: 'Password@123' },
    });
    expect(reg.ok()).toBeTruthy();

    await page.goto('/login');
    await page.getByPlaceholder('Enter email').fill(email);
    await page.getByPlaceholder('Enter password').fill('Password@123');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/student/);

    // Visiting /student?tab=subjects directly before OTR shows Course & Stream dropdowns without pre-selection
    await page.goto('/student?tab=subjects');
    await expect(page.getByText(/Choose Class \/ Course/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Choose Exam Stream/i)).toBeVisible();

    // On Quick Auto-Fill (view=otr), ID Card Type panel must stay hidden until student picks Yes or No
    await page.getByRole('link', { name: /OTR Details/i }).click();
    await expect(page.getByText(/Quick Auto-Fill: Are you from Rajasthan\?/i)).toBeVisible();
    await expect(page.getByText('Select ID Card Type *')).toHaveCount(0);

    await page.getByRole('button', { name: /NO — Other State/i }).click();
    await expect(page.getByText('Select ID Card Type *')).toBeVisible();

    // Photo capture works once and displays Allowed once rule after confirmation
    await expect(page.getByText(/Allowed: JPG, JPEG, PNG, WEBP · Max 2 MB · Allowed once/i)).toBeVisible();
    await page.getByRole('button', { name: /Take Photo \/ Use Sample Photo/i }).click();
    await expect(page.getByText('What AI sees in this pic:')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: /Yes, Use This Student Profile Photo/i }).click();
    await expect(page.getByText(/Student Photo uploaded \(Allowed once\)/i)).toBeVisible({ timeout: 10_000 });
  });

  test('student preview Validate with AI and Consent verification modal work cleanly', async ({ page, request }) => {
    const stu = await createOtrReadyStudent(request, 'preview');
    await page.goto('/login');
    await page.getByPlaceholder('Enter email').fill(stu.email);
    await page.getByPlaceholder('Enter password').fill(stu.password);
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/student/);
    await page.getByRole('button', { name: /6\. Preview & Submit/i }).click();
    await expect(page.getByRole('button', { name: /Validate with AI/i })).toBeVisible();
    await page.getByRole('button', { name: /Validate with AI/i }).click();
    await expect(page.getByText(/AI Validation:/i)).toBeVisible({ timeout: 15_000 });

    // Clicking the Consent checkbox triggers the Pre-Consent Basic Verification modal
    await page.getByText(/Student Consent & Declaration/i).click();
    await expect(page.getByText(/Pre-Consent Basic Verification/i)).toBeVisible();
    await expect(page.getByText(/Active Fee Window/i)).toBeVisible();
    await page.getByRole('button', { name: /Close & Edit Form/i }).click();
  });

  test('submitted students can edit OTR and copy flash notifications on HTTP', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    });
    await page.goto('/login');
    await page.getByPlaceholder('Enter email').fill('rahul.meena@demo.org');
    await page.getByPlaceholder('Enter password').fill('incorrect-password');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page.getByTestId('global-toast-stack')).toBeVisible();
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Copied ✓', exact: true })).toBeVisible();

    await page.getByPlaceholder('Enter password').fill('Student@123');
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/student/);
    await page.getByRole('link', { name: /OTR Details/i }).click();
    await expect(page.getByRole('button', { name: 'Update OTR Details', exact: true })).toBeEnabled();
  });

  test('student AI chat and form split can be resized with keyboard and pointer', async ({ page, request }) => {
    const stu = await createOtrReadyStudent(request, 'split');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login');
    await page.getByPlaceholder('Enter email').fill(stu.email);
    await page.getByPlaceholder('Enter password').fill(stu.password);
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/student/);

    await page.goto('/student?view=apply-ai');
    await expect(page.getByText(/I've loaded your saved OTR profile/i)).toBeVisible({ timeout: 15_000 });
    const divider = page.getByRole('separator', { name: 'Resize chat and application form panels' });
    await expect(divider).toBeVisible();
    await divider.scrollIntoViewIfNeeded();

    const initialSplit = Number(await divider.getAttribute('aria-valuenow'));
    await divider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(divider).toHaveAttribute('aria-valuenow', String(initialSplit + 2));

    const bounds = await divider.boundingBox();
    if (!bounds) throw new Error('The student split divider has no visible bounds.');
    const dragY = Math.min(820, bounds.y + 40);
    await page.mouse.move(bounds.x + bounds.width / 2, dragY);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2 + 120, dragY, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => Number(await divider.getAttribute('aria-valuenow'))).toBeGreaterThan(initialSplit + 2);
    const updatedSplit = await divider.getAttribute('aria-valuenow');
    if (!updatedSplit) throw new Error('The student split divider did not report its updated size.');

    await page.getByRole('link', { name: /OTR Details/i }).click();
    const otrDivider = page.getByRole('separator', { name: 'Resize chat and OTR form panels' });
    await expect(otrDivider).toBeVisible();
    await expect(otrDivider).toHaveAttribute('aria-valuenow', updatedSplit);
  });

  test('Apply with AI removes private numbers and guides course, OTR, and document actions', async ({ page, request }) => {
    const stu = await createOtrReadyStudent(request, 'applyai');
    let submittedBody: { query: string; history?: { role: string; content: string }[] } | null = null;
    await page.route('**/api/v1/rag/apply-assist', async (route) => {
      const body = route.request().postDataJSON() as { query: string; history?: { role: string; content: string }[] };
      if (body.query !== '__init__') submittedBody = body;
      await route.continue();
    });

    await page.goto('/login');
    await page.getByPlaceholder('Enter email').fill(stu.email);
    await page.getByPlaceholder('Enter password').fill(stu.password);
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/student/);
    await page.goto('/student?view=apply-ai');
    await expect(page.getByText(/I've loaded your saved OTR profile/i)).toBeVisible({ timeout: 15_000 });

    const chatInput = page.getByPlaceholder(/Type e.g. 'Select SRSEC-12'/i);
    await chatInput.fill('Select 12th class Hindi. Upload documents. Jan Aadhaar 0000000000');
    const sendButton = page.getByRole('button', { name: 'Send', exact: true });
    await expect(sendButton).toBeEnabled();
    await sendButton.click();

    await expect.poll(() => submittedBody).not.toBeNull();
    if (!submittedBody) throw new Error('Apply with AI did not submit the chat request.');
    expect(submittedBody.query).not.toContain('0000000000');
    expect(JSON.stringify(submittedBody.history ?? [])).not.toContain('0000000000');
    await expect(page.getByText(/I removed the private number before processing your message/i)).toBeVisible();
    await expect(page.getByText(/Jan Aadhaar verification or profile updates must be done/i)).toBeVisible();
    await expect(page.getByText(/Chat text cannot attach a file/i)).toBeVisible();
    const selectedCourse = page.locator('#apply-ai-chat-form-workspace select').nth(1);
    await expect.poll(() => selectedCourse.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent || '')).toContain('SRSEC-12');
    const hindiSubject = page
      .locator('#apply-ai-chat-form-workspace label')
      .filter({ hasText: 'Hindi' })
      .locator('input[type="checkbox"]')
      .first();
    await expect(hindiSubject).toBeChecked();
    await expect(page.locator('#apply-ai-chat-form-workspace select').first()).toHaveValue(
      'MARKSHEET_12TH_ELIGIBILITY'
    );
    await expect(page.locator('#apply-ai-chat-form-workspace input[type="file"]').first()).toBeEnabled();
  });

  test('new-student OTR chat keeps Jan Aadhaar numbers out of chat and directs to the secure field', async ({ page, request }) => {
    const email = `e2e.otr.secure.${Date.now()}@demo.org`;
    const registration = await request.post('/api/v1/auth/register', {
      data: { email, full_name: 'Secure OTR Student', password: 'Password@123' },
    });
    expect(registration.ok()).toBeTruthy();

    await page.goto('/login');
    await page.getByPlaceholder('Enter email').fill(email);
    await page.getByPlaceholder('Enter password').fill('Password@123');
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/student/);
    await page.goto('/student?view=apply-ai');

    const chatInput = page.getByPlaceholder(/Say e.g./i);
    await chatInput.fill('Use Jan Aadhaar 0000000000');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();

    await expect(chatInput).toHaveValue('');
    await expect(page.getByText(/I did not send or save the number from chat/i)).toBeVisible();
    await expect(page.getByPlaceholder(/10 digits e.g./i)).toBeVisible();
    await expect(page.getByText('0000000000', { exact: true })).toHaveCount(0);
  });

  test('student view=otr supports photo upload progress/time and popup document preview', async ({ page, request }) => {
    const email = `e2e.viewotr.${Date.now()}@demo.org`;
    const reg = await request.post('/api/v1/auth/register', {
      data: { email, full_name: 'OTR View Student', password: 'Password@123' },
    });
    expect(reg.ok()).toBeTruthy();

    await page.goto('/login');
    await page.getByPlaceholder('Enter email').fill(email);
    await page.getByPlaceholder('Enter password').fill('Password@123');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/student/);
    await page.getByRole('link', { name: /OTR Details/i }).click();
    await expect(page).toHaveURL(/\/student\?view=otr/);

    // Photo capture in view=otr shows progress + timer + AI confirmation card
    await page.getByRole('button', { name: /Take Photo \/ Use Sample Photo/i }).click();
    await expect(page.getByText('What AI sees in this pic:')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Browser Photo Quality Check/i)).toBeVisible();
    await page.getByRole('button', { name: /Yes, Use This Student Profile Photo/i }).click();
    await expect(page.getByText(/Photo saved to OTR/i)).toBeVisible({ timeout: 10_000 });

    // Uploaded OTR Documents card shows View button and opens popup modal
    await expect(page.getByText(/Uploaded OTR Documents/i)).toBeVisible();
    await page.getByRole('button', { name: /^View$/i }).first().click();
    await expect(page.getByRole('button', { name: /Close ×/i })).toBeVisible();
    await page.getByRole('button', { name: /Close ×/i }).click();

    // Fresh student visiting /student?tab=subjects sees no course, stream, or subjects selected by default
    await page.goto('/student?tab=subjects');
    await expect(page.getByText(/Please select a Class \/ Course above to view and choose subjects\./i)).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  });

  test('admin portal displays local AI governance, rules, Excel export, and jargon-free monitoring', async ({ page }) => {
    await page.goto('/login');
    await page.getByPlaceholder('Enter email').fill('admin@demo.org');
    await page.getByPlaceholder('Enter password').fill('Admin@123');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/admin/);
    await page.getByRole('button', { name: /AI Engines & Flows/i }).click();
    await expect(page.getByText(/Student Photo AI Guard/i)).toBeVisible();
    await expect(page.getByText(/Discover Installed Local Models/i)).toBeVisible();
    await expect(page.getByText(/Super Admin Per-Flow AI Engine Mapping/i)).toBeVisible();

    await page.getByRole('button', { name: /Student Applications/i }).click();
    await expect(page.getByRole('button', { name: /Export Excel/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Custom Export/i })).toBeVisible();
    await expect(page.getByText(/All Form Flows Tokens/i)).toBeVisible();
    await expect(page.getByText(/AI Tokens & Form Costing/i)).toBeVisible();

    await page.getByRole('button', { name: /Knowledge & Rules/i }).click();
    await expect(page.getByText(/Dynamic Form, Age, Domicile & Fee Rules/i)).toBeVisible();

    await page.getByRole('button', { name: /Monitoring/i }).click();
    await expect(page.getByText(/System Performance & AI Audit Telemetry/i)).toBeVisible();
    await expect(page.getByText('Request Telemetry', { exact: true })).toBeVisible();
    await expect(page.getByText('Workflow Trace Log', { exact: true })).toBeVisible();
    await expect(page.getByText('Prompt & Timing Audit', { exact: true })).toBeVisible();
    await expect(page.getByText('Automated Quality Checks', { exact: true })).toBeVisible();
    await expect(page.getByText(/AI \/ LLM \/ SLM Cost Calculation, Token Consumption & Cloud Comparison/i)).toBeVisible();
    await expect(page.getByText(/Net Profit \/ Cost Savings Retained/i)).toBeVisible();
    await expect(page.getByText(/Same-Level Cloud Model Cost Comparison \(Google vs Meta vs Microsoft vs Amazon\)/i)).toBeVisible();
    await expect(page.getByText(/Day-Wise Token Consumption & Provider Cost Breakdown/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Last 7 Days/i })).toBeVisible();

    await page.getByRole('button', { name: /^Masters$/i }).click();
    await expect(page.getByText(/Required Supporting Documents by Course Level/i)).toBeVisible();

    // Admin front portal menu link navigates directly to AI Cost & Cloud Benchmark view
    await page.getByRole('link', { name: /AI Cost & Cloud Compare/i }).click();
    await expect(page).toHaveURL(/\/admin\?tab=ai-costs/);
    await expect(page.getByText(/AI \/ LLM \/ SLM Cost Calculation, Token Consumption & Cloud Comparison/i)).toBeVisible();
  });

  test('student counselor assistant guides 10th-passed student and notifications show sample entries', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('button', { name: /Notices & Circulars/i })).toBeVisible();

    await page.getByPlaceholder('Enter email').fill('student@demo.org');
    await page.getByPlaceholder('Enter password').fill('Student@123');
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/student/);

    await page.goto('/student?view=ai-helper');
    await page.getByRole('button', { name: /I am 10th passed, what should I do next\?/i }).first().click();
    await expect(page.getByText(/Senior Secondary \(Class 12th/i)).toBeVisible({ timeout: 10_000 });
  });
});
