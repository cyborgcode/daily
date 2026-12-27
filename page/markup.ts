// The page's own markup. The script in daily.js fills it and moves parts of it around.
export const MARKUP = `<nav id="tabs" aria-label="Views"><button data-tab="blocks">Blocks</button><button data-tab="list">Today list</button></nav>
<header><div><h1 id="title">Daily</h1><p id="sum">Getting your blocks…</p></div><button id="undo" disabled>Undo</button><button id="jump">Today</button></header>
<nav id="week" aria-label="Days of the week"></nav>
<div id="scroll" tabindex="-1"><div id="plate"><div id="hours"></div><div id="lane"></div></div></div>
<section id="box" aria-labelledby="h-box">
<div id="toast" role="status" hidden><span></span><button>Undo</button></div>
<div class="top" id="rest"><h2 id="h-box">Your blocks</h2><button id="cut" aria-pressed="false" aria-label="Scissors, to cut a block"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="6.5" r="2.7"/><circle cx="5.5" cy="17.5" r="2.7"/><path d="M7.8 8 21 17.5M7.8 16 21 6.5"/></svg></button><button id="new">New block</button></div>
<div class="top" id="aimed" hidden><h2 id="aimtext"></h2><button id="auto" class="solid">Next gap</button><button id="edit">Edit</button><button id="stop">Cancel</button></div>
<p id="msg" role="status"></p>
<div id="tray"></div>
</section>
<main id="list"><div id="paper" tabindex="-1"><div></div></div><div id="foot"></div></main>
<dialog id="sheet" aria-labelledby="s-title"><form id="form" autocomplete="off"></form></dialog>
`;
