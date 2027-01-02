// The four keyframes are static by default. Change only on an explicit selection.
const composer = document.querySelector('.composer');
const shots = [...composer.querySelectorAll('button')];
for (const [index, item] of shots.entries()) {
  item.addEventListener('click', () => {
    composer.dataset.shot = String(index);
    composer.querySelector('output').textContent = item.dataset.line;
    composer.querySelector('#time').textContent = item.dataset.time;
    composer.querySelector('#name').textContent = item.dataset.label;
    for (const b of shots) b.setAttribute('aria-pressed', String(b === item));
  });
}
