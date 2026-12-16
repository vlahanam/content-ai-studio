import { parseInstagramLink } from './instagram.js';
import { createPhotoZip, PhotoZipError } from './photo-zip.js';

const form = document.querySelector('#download-form');
const input = document.querySelector('#instagram-url');
const pasteButton = document.querySelector('#paste-button');
const submitButton = form.querySelector('.submit');
const submitLabel = submitButton.querySelector('span');
const status = document.querySelector('#form-status');
const results = document.querySelector('#results');
const photoActions = document.querySelector('#photo-actions');
const selectAllPhotos = document.querySelector('#select-all-photos');
const downloadPhotoZip = document.querySelector('#download-photo-zip');
const photoZipStatus = document.querySelector('#photo-zip-status');
const modes = [...document.querySelectorAll('[data-mode]')];
const labels = { video: 'video', photo: 'ảnh', reel: 'Reels' };
const photoSizes = new Map();
const megabytes = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let zipRequest;

new PerformanceObserver((list) => {
  for (const { name, initiatorType, decodedBodySize, responseStatus } of list.getEntries()) {
    const photo = photoSizes.get(name);
    if (initiatorType !== 'img' || !photo) continue;
    photoSizes.delete(name);
    if (decodedBodySize <= 0 || responseStatus >= 400) continue;
    const { media, size } = photo;
    const mb = decodedBodySize / 1_000_000;
    size.textContent = mb < 0.01 ? '< 0,01 MB' : `${megabytes.format(mb)} MB`;
    size.hidden = !media.complete || !media.naturalWidth;
  }
}).observe({ type: 'resource' });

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
  zipRequest?.abort();
  zipRequest = undefined;
  photoSizes.clear();
  for (const video of results.querySelectorAll('video')) {
    video.removeAttribute('src');
    video.load();
  }
  results.replaceChildren();
  results.hidden = true;
  updatePhotoActions();
  photoZipStatus.textContent = '';
  setStatus();
}

function updatePhotoActions() {
  const checkboxes = [...results.querySelectorAll('.result-select input')];
  const selected = checkboxes.filter((checkbox) => checkbox.checked).length;
  const busy = Boolean(zipRequest);
  photoActions.hidden = checkboxes.length === 0;
  selectAllPhotos.textContent = selected === checkboxes.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả';
  selectAllPhotos.disabled = busy;
  downloadPhotoZip.hidden = selected === 0;
  downloadPhotoZip.disabled = busy;
  downloadPhotoZip.textContent = busy ? 'Đang tạo ZIP…' : `Tải ZIP (${selected} ảnh)`;
  for (const checkbox of checkboxes) checkbox.disabled = busy;
}

function showResults(items) {
  results.classList.toggle('results-album', items.length > 1);
  for (const [index, item] of items.entries()) {
    const card = document.createElement('article');
    card.className = 'result';
    const isVideo = item.type === 'video';
    const kind = isVideo ? 'Video' : 'Ảnh';
    const title = items.length > 1 ? `${kind} · Tệp ${index + 1}` : kind;

    const dimensions = document.createElement('span');
    dimensions.hidden = true;
    const metadata = document.createElement('span');
    metadata.className = 'result-metadata';
    metadata.append(dimensions);
    const showDimensions = (width, height) => {
      if (width > 0 && height > 0) {
        dimensions.textContent = `${width} × ${height} px`;
        dimensions.hidden = false;
      }
    };
    showDimensions(item.width, item.height);

    const preview = document.createElement('div');
    preview.className = isVideo ? 'result-preview result-video' : 'result-preview';
    const media = document.createElement(isVideo ? 'video' : 'img');
    if (isVideo) {
      media.controls = true;
      media.playsInline = true;
      media.preload = dimensions.hidden ? 'metadata' : 'none';
      media.setAttribute('aria-label', title);
      media.addEventListener('resize', () => showDimensions(media.videoWidth, media.videoHeight));
    } else {
      media.alt = title;
      media.loading = 'lazy';
      const size = document.createElement('span');
      size.hidden = true;
      metadata.append(size);
      photoSizes.set(new URL(item.preview, document.baseURI).href, { media, size });
      media.addEventListener('load', () => {
        showDimensions(media.naturalWidth, media.naturalHeight);
        size.hidden = !size.textContent;
      });
    }
    const fallback = document.createElement('p');
    fallback.className = 'preview-error';
    fallback.setAttribute('role', 'status');
    fallback.hidden = true;
    media.addEventListener('error', () => {
      media.hidden = true;
      fallback.textContent = 'Không thể hiển thị bản xem trước.';
      fallback.hidden = false;
    });
    media.src = item.preview;
    preview.append(media, fallback);

    const actions = document.createElement('div');
    actions.className = 'result-actions';
    const label = document.createElement(isVideo ? 'span' : 'label');
    if (!isVideo) {
      label.className = 'result-select';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = item.download;
      checkbox.dataset.number = index + 1;
      checkbox.setAttribute('aria-label', `Chọn ${title}`);
      label.append(checkbox);
      card.addEventListener('click', (event) => {
        if (!event.target.closest('a, label')) checkbox.click();
      });
    }
    const details = document.createElement('span');
    details.append(title, metadata);
    label.append(details);
    const link = document.createElement('a');
    link.href = item.download;
    link.textContent = 'Tải xuống';
    link.setAttribute('aria-label', `Tải xuống ${title}`);
    actions.append(label, link);
    card.append(preview, actions);
    results.append(card);
  }
  results.hidden = false;
  updatePhotoActions();
  setStatus(`Tìm thấy ${items.length} tệp.`);
}

results.addEventListener('change', (event) => {
  if (!event.target.matches('.result-select input')) return;
  photoZipStatus.textContent = '';
  updatePhotoActions();
});

selectAllPhotos.addEventListener('click', () => {
  const checkboxes = [...results.querySelectorAll('.result-select input')];
  const select = checkboxes.some((checkbox) => !checkbox.checked);
  for (const checkbox of checkboxes) checkbox.checked = select;
  photoZipStatus.textContent = '';
  updatePhotoActions();
});

downloadPhotoZip.addEventListener('click', async () => {
  const selected = [...results.querySelectorAll('.result-select input:checked')];
  if (zipRequest || !selected.length) return;
  const request = new AbortController();
  zipRequest = request;
  photoZipStatus.textContent = '';
  updatePhotoActions();

  try {
    const photos = selected.map(({ value, dataset }) => ({ url: value, number: dataset.number }));
    const archive = await createPhotoZip(photos, request.signal);
    request.signal.throwIfAborted();

    const url = URL.createObjectURL(archive);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'instagram-photos.zip';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    if (!request.signal.aborted) {
      photoZipStatus.textContent = error instanceof PhotoZipError
        ? error.message
        : 'Không thể tạo tệp ZIP. Hãy thử lại.';
    }
  } finally {
    if (zipRequest === request) {
      zipRequest = undefined;
      updatePhotoActions();
    }
  }
});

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
      ? 'Hãy nhập liên kết hợp lệ đến nội dung trên Instagram.'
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
    submitLabel.textContent = 'Xem trước';
  }
});
