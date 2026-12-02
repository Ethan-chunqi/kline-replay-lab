export function createDrawingToolbar(rail, onTool) {
  const hint = document.getElementById('drawingHint');
  function setTool(tool) {
    for (const button of rail.querySelectorAll('[data-tool]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    }
    const touch = matchMedia('(pointer: coarse)').matches;
    const hints = {
      pan: touch ? '单指拖动平移，双指缩放。' : '按住左键拖动平移，滚轮缩放。',
      trend: '拖动或点两处画线。点中点或百分比选线，再拖动两端调整。',
      rectangle: '拖出测量框，或依次点两个对角。',
    };
    hint.textContent = hints[tool] + (touch ? '' : '同时按住左右键拖框，可删除框内标注。');
  }
  rail.addEventListener('click', (event) => {
    const button = event.target.closest('[data-tool]');
    if (button) onTool(button.dataset.tool);
  });
  setTool('trend');
  return { setTool };
}
