// "Scaled" text blocks: like Squarespace's auto-fit text, every paragraph is grown on its own to the
// block width (no gaps between them); on desktop the stack is then shrunk if it is taller than the block.
window.fit = function fit() {
  document.querySelectorAll('.scaled').forEach(block => {
    const content = block.querySelector('.sqs-html-content');
    const kids = [...content.children];
    const W = block.clientWidth, H = block.clientHeight;
    if (!W || !H || !kids.length) return;
    const sizes = kids.map(el => {
      el.style.setProperty('--fit', '100px');
      el.style.display = 'inline-block';
      const w = el.getBoundingClientRect().width;
      el.style.display = '';
      return w ? Math.floor(100 * W / w * 10) / 10 : 100;
    });
    const total = sizes.reduce((a, b) => a + b, 0);
    const shrink = innerWidth >= 768 && total > H ? H / total : 1;
    kids.forEach((el, i) => el.style.setProperty('--fit', Math.floor(sizes[i] * shrink * 10) / 10 + 'px'));
  });
};
fit();
