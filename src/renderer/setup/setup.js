document.getElementById('pick-master').addEventListener('click', () => {
  window.digisign.chooseMode('master');
});
document.getElementById('pick-slave').addEventListener('click', () => {
  window.digisign.chooseMode('slave');
});
