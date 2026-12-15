import { parseInstagramLink } from './instagram.js';

const form = document.querySelector('#download-form');
const input = document.querySelector('#instagram-url');
const pasteButton = document.querySelector('#paste-button');
const submitButton = form.querySelector('.submit');
const submitLabel = submitButton.querySelector('span');
const status = document.querySelector('#form-status');
const results = document.querySelector('#results');
const modes = [...document.querySelectorAll('[data-mode]')];
const labels = { video: 'video', photo: 'ảnh', reel: 'Reels', story: 'Story', igtv: 'IGTV' };

function setStatus(message = '', isError = false) {
  status.textContent = message;
  status.hidden = !message;
  status.classList.toggle('error', isError);
}

function selectMode(mode) {
  for (const button of modes) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  const label = `Liên kết ${labels[mode]} Instagram`;
  input.labels[0].textContent = label;
  input.placeholder = `Dán ${label.charAt(0).toLowerCase() + label.slice(1)} vào đây`;
}

function clearFeedback() {
  input.removeAttribute('aria-invalid');
  results.replaceChildren();
  results.hidden = true;
  setStatus();
}

function showResults(items) {
  for (const [index, item] of items.entries()) {
    const row = document.createElement('div');
    row.className = 'result';
    const label = document.createElement('span');
    const kind = item.type === 'video' ? 'Video' : 'Ảnh';
    label.textContent = items.length > 1 ? `${kind} · Tệp ${index + 1}` : kind;
    const link = document.createElement('a');
    link.href = item.download;
    link.textContent = 'Lưu tệp';
    link.setAttribute('aria-label', `Lưu ${label.textContent}`);
    row.append(label, link);
    results.append(row);
  }
  results.hidden = false;
  setStatus(`Tìm thấy ${items.length} tệp. Chọn tệp bạn muốn lưu.`);
}

for (const button of modes) {
  button.addEventListener('click', () => selectMode(button.dataset.mode));
}

for (const link of document.querySelectorAll('[data-select]')) {
  link.addEventListener('click', () => {
    selectMode(link.dataset.select);
    input.focus({ preventScroll: true });
  });
}

input.addEventListener('input', clearFeedback);

pasteButton.addEventListener('click', async () => {
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) {
      setStatus('Bộ nhớ tạm đang trống. Hãy sao chép liên kết từ Instagram.');
      return;
    }
    input.value = text.slice(0, input.maxLength);
    clearFeedback();
  } catch {
    setStatus('Hãy dán liên kết vào ô bằng Ctrl+V, ⌘V hoặc menu Dán.');
  } finally {
    input.focus();
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitButton.disabled) return;
  clearFeedback();

  const link = parseInstagramLink(input.value);
  if (!link) {
    input.setAttribute('aria-invalid', 'true');
    setStatus(input.value.trim()
      ? 'Hãy nhập liên kết bài viết, Reels, Story hoặc IGTV hợp lệ từ Instagram.'
      : 'Bạn chưa nhập liên kết Instagram.', true);
    input.focus();
    return;
  }

  input.readOnly = true;
  pasteButton.disabled = true;
  submitButton.disabled = true;
  submitLabel.textContent = 'Đang tìm…';
  setStatus('Đang kiểm tra nội dung công khai trên Instagram…');

  try {
    const response = await fetch('/api/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: link.url })
    });
    const data = await response.json();
    if (!response.ok) {
      setStatus(data.error ?? 'Không thể xử lý liên kết lúc này.', true);
      return;
    }
    showResults(data.items);
  } catch {
    setStatus('Không kết nối được với máy chủ. Hãy thử lại sau.', true);
  } finally {
    input.readOnly = false;
    pasteButton.disabled = false;
    submitButton.disabled = false;
    submitLabel.textContent = 'Tải xuống';
  }
});
