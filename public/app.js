const templateSetSelect = document.getElementById('templateSetSelect');
const templateSetName = document.getElementById('templateSetName');
const templateFileSelect = document.getElementById('templateFileSelect');
const sourceImageSelect = document.getElementById('sourceImageSelect');
const templateCanvas = document.getElementById('templateCanvas');
const placeholderInfo = document.getElementById('placeholderInfo');
const processResult = document.getElementById('processResult');
const refreshTemplates = document.getElementById('refreshTemplates');
const refreshSourceImages = document.getElementById('refreshSourceImages');
const newTemplateSet = document.getElementById('newTemplateSet');
const deleteTemplateSet = document.getElementById('deleteTemplateSet');
const saveMeta = document.getElementById('saveMeta');
const templateOrientation = document.getElementById('templateOrientation');
const uploadTemplateFiles = document.getElementById('uploadTemplateFiles');
const processImage = document.getElementById('processImage');
const batchProcess = document.getElementById('batchProcess');
const batchProgress = document.getElementById('batchProgress');
const batchStatus = document.getElementById('batchStatus');
const batchStats = document.getElementById('batchStats');
const batchError = document.getElementById('batchError');
const batchCancel = document.getElementById('batchCancel');
const selectAllSourceImages = document.getElementById('selectAllSourceImages');
const uploadSourceImages = document.getElementById('uploadSourceImages');
const sourceUploadInput = document.getElementById('sourceUploadInput');
const deleteSelectedImages = document.getElementById('deleteSelectedImages');
const clearAllImages = document.getElementById('clearAllImages');
const templateUploadInput = document.getElementById('templateUploadInput');
const addPlaceholder = document.getElementById('addPlaceholder');
const deletePlaceholder = document.getElementById('deletePlaceholder');
const createTemplateModal = document.getElementById('createTemplateModal');
const confirmDeleteModal = document.getElementById('confirmDeleteModal');
const modalTemplateName = document.getElementById('modalTemplateName');
const modalError = document.getElementById('modalError');
const modalCancel = document.getElementById('modalCancel');
const modalConfirm = document.getElementById('modalConfirm');
const deleteCancel = document.getElementById('deleteCancel');
const deleteConfirm = document.getElementById('deleteConfirm');
const deleteConfirmText = document.getElementById('deleteConfirmText');

let currentTemplateSet = null;
let currentMeta = null;
let currentTemplateFile = null;
let currentPlaceholders = [];
let currentImage = null;
let dragPoint = null;
let selectedPlaceholderIndex = -1;
let pendingDeleteTemplateSet = null;
let pendingDeletePlaceholder = false;
const canvasRect = templateCanvas.getBoundingClientRect();
const ctx = templateCanvas.getContext('2d');

const API_BASE = window.location.protocol === 'file:' ? 'http://localhost:3000' : '';

function fetchJson(url, options) {
  const opts = options || {};
  return fetch(API_BASE + url, opts).then((res) => {
    if (!res.ok) {
      return res.json().then((data) => {
        throw new Error((data && data.error) || ('HTTP ' + res.status));
      });
    }
    return res.json();
  });
}

function computeAffineTransform(src, dst) {
  const [x0, y0] = src[0];
  const [x1, y1] = src[1];
  const [x2, y2] = src[2];
  const [u0, v0] = dst[0];
  const [u1, v1] = dst[1];
  const [u2, v2] = dst[2];
  const den = x0 * (y1 - y2) + x1 * (y2 - y0) + x2 * (y0 - y1);
  if (!den) return null;

  const a = (u0 * (y1 - y2) + u1 * (y2 - y0) + u2 * (y0 - y1)) / den;
  const b = (v0 * (y1 - y2) + v1 * (y2 - y0) + v2 * (y0 - y1)) / den;
  const c = (u0 * (x2 - x1) + u1 * (x0 - x2) + u2 * (x1 - x0)) / den;
  const d = (v0 * (x2 - x1) + v1 * (x0 - x2) + v2 * (x1 - x0)) / den;
  const e = (u0 * (x1 * y2 - x2 * y1) + u1 * (x2 * y0 - x0 * y2) + u2 * (x0 * y1 - x1 * y0)) / den;
  const f = (v0 * (x1 * y2 - x2 * y1) + v1 * (x2 * y0 - x0 * y2) + v2 * (x0 * y1 - x1 * y0)) / den;

  return { a, b, c, d, e, f };
}

function drawTriangle(ctx, image, srcTri, dstTri) {
  const matrix = computeAffineTransform(srcTri, dstTri);
  if (!matrix) return;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(dstTri[0][0], dstTri[0][1]);
  ctx.lineTo(dstTri[1][0], dstTri[1][1]);
  ctx.lineTo(dstTri[2][0], dstTri[2][1]);
  ctx.closePath();
  ctx.clip();
  ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
  ctx.drawImage(image, 0, 0);
  ctx.restore();
}

// Expand triangle vertices outward from its center by `amount` pixels
function expandTri(tri, amount) {
  const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3;
  const cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
  return tri.map(([x, y]) => {
    const dx = x - cx, dy = y - cy;
    const dist = Math.hypot(dx, dy) || 1;
    return [x + (dx / dist) * amount, y + (dy / dist) * amount];
  });
}

function drawImageToQuad(ctx, image, quad) {
  const tl = quad.topLeft, tr = quad.topRight, br = quad.bottomRight, bl = quad.bottomLeft;

  // If the quad is approximately rectangular (within 5px tolerance),
  // use a single drawImage call — no diagonal, no seam.
  const topFlat = Math.abs(tl.y - tr.y) < 20 && Math.abs(bl.y - br.y) < 20;
  const leftFlat = Math.abs(tl.x - bl.x) < 20 && Math.abs(tr.x - br.x) < 20;
  if (topFlat && leftFlat) {
    const x = Math.min(tl.x, bl.x);
    const y = Math.min(tl.y, tr.y);
    const w = Math.max(tr.x, br.x) - x;
    const h = Math.max(bl.y, br.y) - y;
    ctx.save();
    ctx.drawImage(image, x, y, w, h);
    ctx.restore();
    return;
  }

  // Non-rectangular quad: split into two triangles along topLeft→bottomRight diagonal.
  // Expand each triangle's clip outward by 1px so they overlap and cover the anti-alias seam.
  const w = image.width;
  const h = image.height;
  const srcTri1 = [[0, 0], [w, 0], [w, h]];
  const srcTri2 = [[0, 0], [w, h], [0, h]];
  const dst = [tl, tr, br, bl].map((p) => [p.x, p.y]);

  drawTriangle(ctx, image, srcTri1, expandTri([dst[0], dst[1], dst[2]], 1));
  drawTriangle(ctx, image, srcTri2, expandTri([dst[0], dst[2], dst[3]], 1));
}

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url + '?_=' + Date.now();
  });
}

function getFileNameWithoutExtension(name) {
  return name.replace(/\.[^/.]+$/, '');
}

function getOrientation(w, h) {
  const ratio = w / h;
  if (ratio > 1.05) return 'horizontal';
  if (ratio < 0.95) return 'vertical';
  return 'square';
}

function orientationLabel(orientation) {
  if (orientation === 'horizontal') return '[横] ';
  if (orientation === 'vertical') return '[竖] ';
  return '[方] ';
}

async function saveOutput(sourceImage, outputName, canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  const formData = new FormData();
  formData.append('sourceImage', sourceImage);
  formData.append('outputName', outputName);
  formData.append('image', blob, outputName);

  return fetchJson('/api/save-output', {
    method: 'POST',
    body: formData,
  });
}

async function loadTemplateSets() {
  const sets = await fetchJson('/api/templates');
  templateSetSelect.innerHTML = '';
  sets.forEach((set) => {
    const option = document.createElement('option');
    option.value = set.id;
    option.textContent = `${set.name} (${set.templateCount})`;
    templateSetSelect.appendChild(option);
  });
  if (sets.length > 0) {
    templateSetSelect.selectedIndex = 0;
    await selectTemplateSet(sets[0].id);
  }
}

async function loadSourceImages() {
  const files = await fetchJson('/api/source-images');
  sourceImageSelect.innerHTML = '';
  for (const file of files) {
    // Detect orientation by loading the image
    let orientation = '';
    try {
      const img = await loadImageElement(API_BASE + '/source-images/' + encodeURIComponent(file));
      orientation = orientationLabel(getOrientation(img.width, img.height));
    } catch (e) {
      orientation = '';
    }
    const option = document.createElement('option');
    option.value = file;
    option.textContent = orientation + file;
    sourceImageSelect.appendChild(option);
  }
}

async function selectTemplateSet(id) {
  currentTemplateSet = id;
  const meta = await fetchJson(`/api/templates/${encodeURIComponent(id)}`);
  currentMeta = meta;
  templateSetName.textContent = meta.templateSetName || id;
  templateFileSelect.innerHTML = '';
  meta.templateFiles.forEach((item) => {
    const label = orientationLabel(item.orientation || 'square');
    const option = document.createElement('option');
    option.value = item.filename;
    option.textContent = label + item.filename;
    option.title = item.filename;
    templateFileSelect.appendChild(option);
  });
  if (meta.templateFiles.length > 0) {
    templateFileSelect.selectedIndex = 0;
    selectTemplateFile(meta.templateFiles[0].filename);
  } else {
    ctx.clearRect(0, 0, templateCanvas.width, templateCanvas.height);
    placeholderInfo.textContent = '当前模板集无模板文件。请上传PNG模板。';
  }
}

async function selectTemplateFile(filename) {
  currentTemplateFile = filename;
  const fileInfo = currentMeta.templateFiles.find((item) => item.filename === filename);
  if (!fileInfo) return;
  currentPlaceholders = [...(fileInfo.placeholders || [])];
  templateOrientation.value = fileInfo.orientation || 'square';
  await renderCanvas();
  const fnEl = document.getElementById('selectedTemplateFilename');
  if (fnEl) fnEl.textContent = filename;
}

function drawPlaceholders() {
  currentPlaceholders.forEach((placeholder, idx) => {
    const points = [
      placeholder.points.topLeft,
      placeholder.points.topRight,
      placeholder.points.bottomRight,
      placeholder.points.bottomLeft,
    ];
    ctx.save();
    ctx.strokeStyle = idx === selectedPlaceholderIndex ? '#ff2244' : '#00ccff';
    ctx.lineWidth = idx === selectedPlaceholderIndex ? 1 : 0.5;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    points.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.closePath();
    ctx.stroke();
    points.forEach((p, pointIndex) => {
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#0099ff';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#222';
      ctx.font = 'bold 9px Arial';
      ctx.fillText(`${idx + 1}-${pointIndex + 1}`, p.x + 5, p.y - 4);
    });
    ctx.restore();
  });
}

function pointInPolygon(point, polygonPoints) {
  let inside = false;
  for (let i = 0, j = polygonPoints.length - 1; i < polygonPoints.length; j = i++) {
    const xi = polygonPoints[i].x, yi = polygonPoints[i].y;
    const xj = polygonPoints[j].x, yj = polygonPoints[j].y;
    const intersect = ((yi > point.y) !== (yj > point.y)) && (point.x < (xj - xi) * (point.y - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

async function renderCanvas() {
  const imageUrl = API_BASE + `/templates/${encodeURIComponent(currentTemplateSet)}/${encodeURIComponent(currentTemplateFile)}`;
  const img = new Image();
  img.onload = () => {
    ctx.clearRect(0, 0, templateCanvas.width, templateCanvas.height);
    ctx.drawImage(img, 0, 0, templateCanvas.width, templateCanvas.height);
    drawPlaceholders();
    placeholderInfo.textContent = `${currentPlaceholders.length} 个占位区。点击并拖动点进行调整。`;  
  };
  img.onerror = () => {
    ctx.clearRect(0, 0, templateCanvas.width, templateCanvas.height);
    placeholderInfo.textContent = '加载模板失败，请检查模板是否存在。';
  };
  img.src = imageUrl + '?_=' + Date.now();
}

function getMousePosition(event) {
  const rect = templateCanvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * templateCanvas.width,
    y: ((event.clientY - rect.top) / rect.height) * templateCanvas.height,
  };
}

function findPoint(position) {
  const threshold = 7;
  for (let i = 0; i < currentPlaceholders.length; i += 1) {
    const points = [
      currentPlaceholders[i].points.topLeft,
      currentPlaceholders[i].points.topRight,
      currentPlaceholders[i].points.bottomRight,
      currentPlaceholders[i].points.bottomLeft,
    ];
    for (let j = 0; j < points.length; j += 1) {
      const p = points[j];
      const dist = Math.hypot(position.x - p.x, position.y - p.y);
      if (dist < threshold) {
        return { placeholderIndex: i, pointKey: ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'][j] };
      }
    }
  }
  return null;
}

templateCanvas.addEventListener('mousedown', (event) => {
  const pos = getMousePosition(event);
  const hit = findPoint(pos);
  if (hit) {
    dragPoint = { ...hit };
    selectedPlaceholderIndex = dragPoint.placeholderIndex;
    renderCanvas();
    return;
  }
  // not hitting a control point: check polygon selection
  for (let i = 0; i < currentPlaceholders.length; i++) {
    const poly = [
      currentPlaceholders[i].points.topLeft,
      currentPlaceholders[i].points.topRight,
      currentPlaceholders[i].points.bottomRight,
      currentPlaceholders[i].points.bottomLeft,
    ];
    if (pointInPolygon(pos, poly)) {
      selectedPlaceholderIndex = i;
      renderCanvas();
      return;
    }
  }
  selectedPlaceholderIndex = -1;
  renderCanvas();
});

templateCanvas.addEventListener('mousemove', (event) => {
  if (!dragPoint) return;
  const pos = getMousePosition(event);
  const placeholder = currentPlaceholders[dragPoint.placeholderIndex];
  if (!placeholder) return;
  placeholder.points[dragPoint.pointKey] = { x: Math.max(0, Math.min(1200, pos.x)), y: Math.max(0, Math.min(1200, pos.y)) };
  renderCanvas();
});

templateCanvas.addEventListener('mouseup', () => {
  dragPoint = null;
});

templateCanvas.addEventListener('mouseleave', () => {
  dragPoint = null;
});

refreshTemplates.addEventListener('click', loadTemplateSets);
refreshSourceImages.addEventListener('click', loadSourceImages);

templateSetSelect.addEventListener('change', (event) => {
  selectTemplateSet(event.target.value);
});

templateFileSelect.addEventListener('change', (event) => {
  const selected = Array.from(event.target.selectedOptions).map(o => o.value);
  // Show the first selected file for canvas preview
  if (selected.length > 0) {
    selectTemplateFile(selected[0]);
  }
  templateOrientation.value = currentMeta?.templateFiles
    .find(f => f.filename === selected[0])?.orientation || 'square';
});

deleteTemplateSet.addEventListener('click', async () => {
  if (!currentTemplateSet) return;
  if (!currentTemplateSet) return alert('请先选择模板集');
  deleteConfirmText.textContent = `确认删除模板集"${currentTemplateSet}"？此操作不可恢复。`;
  pendingDeleteTemplateSet = currentTemplateSet;
  confirmDeleteModal.style.display = 'flex';
});

deleteCancel.addEventListener('click', () => {
  confirmDeleteModal.style.display = 'none';
  pendingDeleteTemplateSet = null;
  pendingDeletePlaceholder = false;
});

newTemplateSet.addEventListener('click', () => {
  modalTemplateName.value = '';
  modalError.style.display = 'none';
  createTemplateModal.style.display = 'flex';
  modalTemplateName.focus();
});

modalCancel.addEventListener('click', () => {
  createTemplateModal.style.display = 'none';
});

modalConfirm.addEventListener('click', async () => {
  const name = modalTemplateName.value.trim();
  if (!name) {
    modalError.textContent = '请输入显示名称';
    modalError.style.display = 'block';
    return;
  }
  // Auto-generate a unique folder ID from the display name + short timestamp
  const slug = name.replace(/[^\w一-鿿]/g, '').slice(0, 12);
  const id = (slug || 'set') + '-' + Date.now().toString(36).slice(-4);
  modalConfirm.disabled = true;
  modalConfirm.textContent = '创建中...';
  modalError.style.display = 'none';
  const body = 'id=' + encodeURIComponent(id) + '&name=' + encodeURIComponent(name);
  try {
    const result = await fetchJson('/api/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body,
    });
    if (result.error) {
      modalError.textContent = '创建失败：' + result.error;
      modalError.style.display = 'block';
      modalConfirm.disabled = false;
      modalConfirm.textContent = '确定';
      return;
    }
    createTemplateModal.style.display = 'none';
    await loadTemplateSets();
    templateSetSelect.value = id;
    await selectTemplateSet(id);
  } catch (err) {
    modalError.textContent = '错误：' + (err.message || '未知');
    modalError.style.display = 'block';
    console.error('Create template set error:', err);
  }
  modalConfirm.disabled = false;
  modalConfirm.textContent = '确定';
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    createTemplateModal.style.display = 'none';
    confirmDeleteModal.style.display = 'none';
  }
  if (e.key === 'Enter') {
    if (createTemplateModal.style.display === 'flex') {
      modalConfirm.click();
    }
  }
});

uploadTemplateFiles.addEventListener('click', () => {
  if (!currentTemplateSet) return alert('请先选择模板集');
  templateUploadInput.click();
});

templateUploadInput.addEventListener('change', async (event) => {
  const files = Array.from(event.target.files);
  if (!files.length || !currentTemplateSet) return;
  const formData = new FormData();
  files.forEach((file) => formData.append('files', file));
  const result = await fetchJson(`/api/templates/${encodeURIComponent(currentTemplateSet)}/files`, {
    method: 'POST',
    body: formData,
  });
  // Set orientation from dropdown for newly uploaded files
  if (result.meta && result.meta.templateFiles) {
    const uploadOrientation = templateOrientation.value;
    for (const f of result.meta.templateFiles) {
      if (!f.orientation) f.orientation = uploadOrientation;
    }
    await fetchJson(`/api/templates/${encodeURIComponent(currentTemplateSet)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(result.meta),
    });
  }
  await selectTemplateSet(currentTemplateSet);
});

saveMeta.addEventListener('click', async () => {
  if (!currentTemplateSet || !currentMeta) return;
  const templateFile = currentMeta.templateFiles.find((item) => item.filename === currentTemplateFile);
  if (!templateFile) return;
  templateFile.placeholders = currentPlaceholders;
  templateFile.orientation = templateOrientation.value;
  await fetchJson(`/api/templates/${encodeURIComponent(currentTemplateSet)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(currentMeta),
  });
  // Refresh the template file list to show updated orientation label
  const label = orientationLabel(templateOrientation.value);
  const selectedOpt = templateFileSelect.options[templateFileSelect.selectedIndex];
  if (selectedOpt) selectedOpt.textContent = label + templateFile.filename;
  alert('占位区配置已保存');
});

templateOrientation.addEventListener('change', async () => {
  if (!currentMeta) return;
  const selected = Array.from(templateFileSelect.selectedOptions).map(o => o.value);
  if (!selected.length) return;
  // Apply orientation to all selected template files
  for (const filename of selected) {
    const templateFile = currentMeta.templateFiles.find((item) => item.filename === filename);
    if (templateFile) templateFile.orientation = templateOrientation.value;
  }
  // Save immediately
  await fetchJson(`/api/templates/${encodeURIComponent(currentTemplateSet)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(currentMeta),
  });
  // Update labels in the select
  const label = orientationLabel(templateOrientation.value);
  for (const opt of templateFileSelect.selectedOptions) {
    opt.textContent = label + opt.value;
  }
});

addPlaceholder.addEventListener('click', () => {
  if (!currentTemplateFile) return alert('请先选择模板文件');
  // default centered rectangle
  const newSlot = {
    id: `slot-${Date.now()}`,
    name: '占位区',
    points: {
      topLeft: { x: 450, y: 300 },
      topRight: { x: 750, y: 300 },
      bottomRight: { x: 750, y: 600 },
      bottomLeft: { x: 450, y: 600 },
    },
  };
  currentPlaceholders.push(newSlot);
  selectedPlaceholderIndex = currentPlaceholders.length - 1;
  renderCanvas();
});

deletePlaceholder.addEventListener('click', () => {
  if (selectedPlaceholderIndex < 0) return alert('请选择要删除的占位区');
  deleteConfirmText.textContent = '确认删除选中的占位区？';
  pendingDeletePlaceholder = true;
  confirmDeleteModal.style.display = 'flex';
});

deleteConfirm.addEventListener('click', async () => {
  if (!pendingDeleteTemplateSet && !pendingDeletePlaceholder) return;
  if (pendingDeleteTemplateSet) {
    const toDelete = pendingDeleteTemplateSet;
    confirmDeleteModal.style.display = 'none';
    pendingDeleteTemplateSet = null;
    await fetchJson(`/api/templates/${encodeURIComponent(currentTemplateSet)}`, { method: 'DELETE' });
    currentTemplateSet = null;
    currentMeta = null;
    templateSetName.textContent = '';
    templateFileSelect.innerHTML = '';
    await loadTemplateSets();
  } else if (pendingDeletePlaceholder) {
    confirmDeleteModal.style.display = 'none';
    pendingDeletePlaceholder = false;
    currentPlaceholders.splice(selectedPlaceholderIndex, 1);
    selectedPlaceholderIndex = -1;
    renderCanvas();
  }
});

processImage.addEventListener('click', async () => {
  const selectedImages = Array.from(sourceImageSelect.selectedOptions).map((option) => option.value);
  if (!currentTemplateSet || selectedImages.length === 0) return alert('请选择模板集和至少一张原图');
  if (!currentMeta || !currentMeta.templateFiles.length) return alert('当前模板集无模板文件');

  processResult.textContent = '正在生成，请稍候...';
  let totalCount = 0;
  const summary = [];

  try {
    for (const sourceImage of selectedImages) {
      const sourceUrl = API_BASE + `/source-images/${encodeURIComponent(sourceImage)}`;
      const sourceImg = await loadImageElement(sourceUrl);
      const srcOrientation = getOrientation(sourceImg.width, sourceImg.height);
      const srcLabel = orientationLabel(srcOrientation);

      // Filter templates that match the source image's orientation
      const matchingTemplates = currentMeta.templateFiles.filter((t) => {
        const tOri = t.orientation || 'square';
        return tOri === srcOrientation;
      });

      if (!matchingTemplates.length) {
        summary.push(`${srcLabel}${sourceImage} → 跳过（无匹配模板）`);
        continue;
      }

      const outputNameList = [];

      for (const templateFile of matchingTemplates) {
        const templateUrl = API_BASE + `/templates/${encodeURIComponent(currentTemplateSet)}/${encodeURIComponent(templateFile.filename)}`;
        const templateImg = await loadImageElement(templateUrl);
        const canvas = document.createElement('canvas');
        canvas.width = 1200;
        canvas.height = 1200;
        const tempCtx = canvas.getContext('2d');
        tempCtx.clearRect(0, 0, 1200, 1200);

        for (const placeholder of templateFile.placeholders || []) {
          drawImageToQuad(tempCtx, sourceImg, placeholder.points);
        }
        tempCtx.drawImage(templateImg, 0, 0, 1200, 1200);

        const outputName = `${getFileNameWithoutExtension(templateFile.filename)}.jpg`;
        const saveResult = await saveOutput(sourceImage, outputName, canvas);
        if (!saveResult.success) {
          throw new Error(saveResult.error || '保存失败');
        }
        outputNameList.push(outputName);
        totalCount += 1;
      }

      summary.push(`${srcLabel}${sourceImage} → ${outputNameList.length} 张，目录 output/${getFileNameWithoutExtension(sourceImage)}`);
    }

    processResult.textContent = `已完成生成 ${totalCount} 张图片：\n${summary.join('\n')}`;
  } catch (error) {
    processResult.textContent = `生成失败：${error.message || '未知错误'}`;
  }
});

selectAllSourceImages.addEventListener('click', () => {
  Array.from(sourceImageSelect.options).forEach((option) => {
    option.selected = true;
  });
});

uploadSourceImages.addEventListener('click', () => {
  sourceUploadInput.click();
});

sourceUploadInput.addEventListener('change', async (event) => {
  const files = Array.from(event.target.files);
  if (!files.length) return;
  const formData = new FormData();
  files.forEach((file) => formData.append('files', file));
  try {
    const result = await fetchJson('/api/source-images', {
      method: 'POST',
      body: formData,
    });
    if (result.error) {
      alert('上传失败：' + result.error);
      return;
    }
    await loadSourceImages();
    alert('成功上传 ' + result.files.length + ' 张原图');
  } catch (err) {
    alert('上传失败：' + (err.message || '网络错误'));
  }
  sourceUploadInput.value = '';
});

deleteSelectedImages.addEventListener('click', async () => {
  const selected = Array.from(sourceImageSelect.selectedOptions);
  if (!selected.length) return alert('请先选择要删除的原图');
  if (!confirm('确认删除选中的 ' + selected.length + ' 张原图？')) return;
  for (const opt of selected) {
    await fetchJson('/api/source-images/' + encodeURIComponent(opt.value), { method: 'DELETE' });
  }
  await loadSourceImages();
});

clearAllImages.addEventListener('click', async () => {
  const count = sourceImageSelect.options.length;
  if (!count) return;
  if (!confirm('确认清空全部 ' + count + ' 张原图？')) return;
  await fetchJson('/api/source-images', { method: 'DELETE' });
  await loadSourceImages();
});

// ── Batch processing ──────────────────────────────────────

let batchTimer = null;
let currentBatchId = null;

batchProcess.addEventListener('click', async () => {
  if (!currentTemplateSet) return alert('请先选择模板集');
  if (!currentMeta || !currentMeta.templateFiles.length) return alert('当前模板集无模板文件');
  if (!confirm('将对 sourceImages 目录下所有原图进行批量套图，是否继续？')) return;

  batchProcess.disabled = true;
  batchProgress.style.display = 'block';
  batchStatus.textContent = '正在启动...';
  batchStats.textContent = '';
  batchError.textContent = '';

  try {
    const result = await fetchJson('/api/batch-process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateSet: currentTemplateSet }),
    });
    if (result.error) {
      batchError.textContent = result.error;
      batchProcess.disabled = false;
      return;
    }
    currentBatchId = result.batchId;
    pollBatchStatus(result.batchId);
  } catch (err) {
    batchError.textContent = '启动失败：' + (err.message || '未知错误');
    batchProcess.disabled = false;
  }
});

function pollBatchStatus(batchId) {
  batchTimer = setInterval(async () => {
    try {
      const status = await fetchJson('/api/batch-status/' + batchId);
      if (!status || status.status === 'error') {
        batchStatus.textContent = '出错';
        batchError.textContent = status?.lastError || '未知错误';
        clearInterval(batchTimer);
        batchProcess.disabled = false;
        batchCancel.style.display = 'none';
        currentBatchId = null;
        return;
      }
      if (status.status === 'done') {
        batchStatus.textContent = '✓ 完成';
        batchStats.textContent = `处理 ${status.done} 张  |  生成 ${status.generated || 0} 张  |  跳过 ${status.skipped || 0} 张`;
        batchError.textContent = status.errorCount ? `共 ${status.errorCount} 个错误` : '';
        clearInterval(batchTimer);
        batchProcess.disabled = false;
        batchCancel.style.display = 'none';
        currentBatchId = null;
        return;
      }
      if (status.status === 'cancelled') {
        batchStatus.textContent = '已取消';
        batchStats.textContent = `已处理 ${status.done} / ${status.total} 张`;
        clearInterval(batchTimer);
        batchProcess.disabled = false;
        batchCancel.style.display = 'none';
        currentBatchId = null;
        return;
      }
      // running or starting
      const pct = status.total > 0 ? Math.round(status.done / status.total * 100) : 0;
      batchStatus.textContent = `处理中 ${pct}%`;
      batchStats.textContent = `${status.done} / ${status.total} 张  |  生成 ${status.generated || 0} 张  |  跳过 ${status.skipped || 0} 张  |  当前：${status.current || '-'}`;
      if (status.errorCount) {
        batchError.textContent = `错误 ${status.errorCount} 个，最后：${status.lastError}`;
      }
    } catch (err) {
      batchError.textContent = '获取进度失败：' + err.message;
    }
  }, 2000);
}

batchCancel.addEventListener('click', async () => {
  if (!currentBatchId) return;
  clearInterval(batchTimer);
  batchTimer = null;
  batchStatus.textContent = '正在取消...';
  try {
    await fetchJson('/api/batch-status/' + currentBatchId, { method: 'DELETE' });
  } catch (e) {}
  batchStatus.textContent = '已取消';
  batchProcess.disabled = false;
  batchCancel.style.display = 'none';
  currentBatchId = null;
});

window.addEventListener('load', async () => {
  await loadTemplateSets();
  await loadSourceImages();
});
