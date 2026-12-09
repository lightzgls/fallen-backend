import { test, expect, type Page } from "@playwright/test";

async function login(page: Page, email = "admin@fallen.local") {
  await page.goto("/");
  await page.getByLabel(/Email/).fill(email);
  await page.getByLabel(/Mật khẩu/).fill("Local-demo-2026!");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
}
test("admin uses assessment, dictionary, and report pages", async ({
  page,
}) => {
  await login(page);
  await expect(page.getByRole("navigation").getByRole("link")).toHaveText([
    "Đề kiểm tra đầu vào",
    "Quản lý từ điển",
    "Báo lỗi học liệu",
  ]);
  await expect(
    page.getByRole("heading", { name: "Đề kiểm tra trình độ đầu vào" }),
  ).toBeVisible();
  const question = page.getByRole("group", { name: /^Câu 1 ·/ });
  const target = question.getByLabel("Từ đích");
  const original = await target.inputValue();
  const updated = `${original} demo`;
  await target.fill(updated);
  await page.getByRole("button", { name: "Lưu bản nháp", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Phát hành đề", exact: true }),
  ).toBeEnabled();
  await page.reload();
  await expect(target).toHaveValue(updated);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Bỏ bản nháp", exact: true }).click();
  await expect(target).toHaveValue(original);

  await page.getByRole("link", { name: "Quản lý từ điển" }).click();
  await page.getByRole("button", { name: "Thêm mục từ", exact: true }).click();
  const spelling = `browser-${Date.now()}`;
  await page.getByLabel("Cách viết *", { exact: true }).fill(spelling);
  await page.getByLabel("Từ loại *", { exact: true }).fill("noun");
  await page.getByLabel("Nghĩa *", { exact: true }).fill("Từ thử nghiệm");
  await page.getByRole("button", { name: "Lưu bản nháp", exact: true }).click();
  await expect(page.getByText(/Đã lưu bản nháp/)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Cách viết *", { exact: true })).toHaveValue(
    spelling,
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Bỏ bản nháp", exact: true }).click();
  await expect(page.getByText(/Đã lưu bản nháp/)).toHaveCount(0);
  await page.getByRole("link", { name: "Báo lỗi học liệu" }).click();
  await expect(
    page.getByRole("heading", { name: "Báo lỗi học liệu", exact: true }),
  ).toBeVisible();
});
test("a learner cannot enter the admin", async ({ page }) => {
  await login(page, "learner@fallen.local");
  await expect(
    page.getByRole("heading", { name: "Không có quyền truy cập", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Đề kiểm tra đầu vào", exact: true }),
  ).toHaveCount(0);
});
test("admin previews import and applies only resolved selected rows", async ({
  page,
}) => {
  await login(page);
  await page.goto("/#/decks");
  await page.getByRole("button", { name: "Tạo bộ từ", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByLabel(/Tên bộ/)
    .fill(`Import browser ${Date.now()}`);
  await page
    .getByRole("dialog")
    .getByLabel(/Chủ đề/)
    .fill("Kiểm thử");
  await page.getByRole("button", { name: "Tạo bản nháp", exact: true }).click();
  await page
    .getByRole("button", { name: "Nhập hàng loạt", exact: true })
    .click();
  await page
    .getByLabel("Danh sách từ", { exact: true })
    .fill("book\nreservation\nmissing-word-demo");
  await page
    .getByRole("button", { name: "Xem trước danh sách", exact: true })
    .click();
  await expect(
    page.getByRole("cell", { name: "missing-word-demo", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Áp dụng dòng 3", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Chọn nghĩa", exact: true }).click();
  const resolveDialog = page.getByRole("dialog");
  await resolveDialog
    .getByRole("combobox", { name: "Nghĩa trọng tâm", exact: true })
    .selectOption({ index: 1 });
  await resolveDialog
    .getByRole("button", { name: "Xác nhận nghĩa", exact: true })
    .click();
  await expect(
    page.getByRole("checkbox", { name: "Áp dụng dòng 1", exact: true }),
  ).toBeChecked();
  await page
    .getByRole("button", { name: "Áp dụng 2 dòng đã chọn", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Xác nhận áp dụng", exact: true })
    .click();
  await expect(page.getByText(/Đã áp dụng/).first()).toBeVisible();
  await page.getByRole("button", { name: "Về bản nháp", exact: true }).click();
  await expect(page.getByRole("cell", { name: /book/ }).first()).toBeVisible();
  await expect(
    page.getByRole("cell", { name: /reservation/ }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "missing-word-demo", exact: true }),
  ).toHaveCount(0);
});
