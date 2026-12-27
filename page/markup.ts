// The page's own markup. The script in daily.js fills it and moves parts of it around.
export const MARKUP = `<nav id="tabs" aria-label="Views"><button data-tab="blocks">Blocks</button><button data-tab="list">Today list</button></nav>
<header><div><h1 id="title">Daily</h1><p id="sum">Getting your blocks…</p></div><button id="undo" disabled>Undo</button><button id="jump">Today</button></header>
<nav id="week" aria-label="Days of the week"></nav>
<div id="scroll" tabindex="-1"><div id="plate"><div id="hours"></div><div id="lane"></div></div></div>
<section id="box" aria-labelledby="h-box">
<div id="toast" role="status" hidden><span></span><button>Undo</button></div>
<div class="top" id="rest"><h2 id="h-box">Your blocks</h2><button id="cut" aria-pressed="false" aria-label="Scissors, to cut a block"><svg viewBox="0 0 225 225" aria-hidden="true"><g stroke="#16191a" stroke-width="9" stroke-linejoin="round"><path fill="#dcdcda" d="M109 132 122 104 113 88 157 14Q163 5 184 6 186 18 178 32L130 139ZM88 97 216 40Q222 54 214 64L146 108Q138 112 130 107L122 103 95 116Z"/><path fill="#e85d5d" fill-rule="evenodd" d="M66 98 86 94 95 116 64 124A31 31 0 1 1 66 98ZM53 109A16 16 0 1 0 21 109 16 16 0 1 0 53 109ZM110 131 132 139 126 158A31 31 0 1 1 92 166ZM131 187A16 16 0 1 0 99 187 16 16 0 1 0 131 187Z"/><circle cx="140" cy="92" r="6" fill="#dcdcda"/></g></svg></button><button id="new">New block</button></div>
<div class="top" id="aimed" hidden><h2 id="aimtext"></h2><button id="auto" class="solid">Next gap</button><button id="edit">Edit</button><button id="stop">Cancel</button></div>
<p id="msg" role="status"></p>
<div id="tray"></div>
</section>
<main id="list"><div id="paper" tabindex="-1"><div></div></div><div id="foot"></div></main>
<dialog id="sheet" aria-labelledby="s-title"><form id="form" autocomplete="off"></form></dialog>
`;
