export function createDrawingToolbar(rail, onTool) {
  const hint = document.getElementById('drawingHint');
  function setTool(tool) {
    for (const button of rail.querySelectorAll('[data-tool]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    }
    const gesture = matchMedia('(pointer: coarse)').matches ? '双指平移或缩放' : '右键拖动平移';
    hint.textContent = (tool === 'rectangle' ? '拖出测量框，或依次点两个对角。' : '拖动或点两处画线，轻点旧线中点可删除。') + gesture + '。';
  }
  rail.addEventListener('click', (event) => {
    const button = event.target.closest('[data-tool]');
    if (button) onTool(button.dataset.tool);
  });
  setTool('trend');
  return { setTool };
}
