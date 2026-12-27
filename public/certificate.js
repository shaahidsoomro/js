// A long name or title makes the middle text a little smaller, so that everything stays on one page
const content = document.getElementById('content')
let fit = 1
while (content.scrollHeight > content.clientHeight + 1 && fit > 0.6) document.documentElement.style.setProperty('--fit', fit = +(fit - 0.02).toFixed(2))
document.getElementById('print').addEventListener('click', () => print())
