// Reine Hilfsfunktionen ohne Oberfläche: Wochen, Kategorien, Eingabe zerlegen.
'use strict';
const Kern = (() => {
  // Reihenfolge wie ein üblicher Weg durch den Supermarkt
  const KATEGORIEN = [
    ['obst', 'Obst & Gemüse'], ['brot', 'Brot & Gebäck'], ['fleisch', 'Fleisch & Fisch'],
    ['kuehl', 'Milch & Kühlregal'], ['vorrat', 'Vorrat & Kochen'], ['suess', 'Süßes & Snacks'],
    ['tiefkuehl', 'Tiefkühl'], ['getraenke', 'Getränke'], ['drogerie', 'Drogerie'],
    ['haushalt', 'Haushalt'], ['tiere', 'Tiere'], ['sonstiges', 'Sonstiges'],
  ];
  // Der längste passende Wortteil gewinnt: "Apfelsaft" → Getränke, "Apfel" → Obst
  const WORTE = {
    obst: 'apfel äpfel banane birne traube beere kirsche pflaume pfirsich nektarine mango ananas melone kiwi zitrone limette orange mandarine clementine avocado tomate gurke paprika salat karotte möhre zwiebel knoblauch kartoffel zucchini aubergine brokkoli blumenkohl kohl kohlrabi lauch porree spinat pilz champignon radieschen sellerie fenchel spargel kürbis ingwer kräuter petersilie basilikum schnittlauch rucola obst gemüse rosenkohl süßkartoffel rote_bete mais',
    brot: 'brot brötchen toast toastbrot baguette brezel croissant semmel laugen ciabatta kuchen wrap knäckebrot',
    fleisch: 'fleisch hackfleisch hack hähnchen huhn pute rind schwein schnitzel steak wurst würstchen salami schinken speck aufschnitt lachs fisch thunfisch garnele leberkäse mett',
    kuehl: 'milch butter margarine käse mozzarella parmesan feta quark joghurt jogurt sahne schmand crème_fraîche frischkäse skyr ei eier tofu hummus pudding hafermilch buttermilch hefe',
    vorrat: 'nudel nudeln spaghetti pasta reis mehl zucker salz pfeffer öl olivenöl essig senf ketchup mayo mayonnaise soße sauce pesto passierte tomatenmark dosentomaten brühe linsen bohnen kichererbsen müsli haferflocken cornflakes honig marmelade nutella gewürz backpulver vanillezucker couscous konserve dose suppe nüsse erdnussbutter',
    suess: 'schokolade schoko keks kekse chips gummibärchen bonbon süßigkeiten riegel lakritz popcorn salzstangen cracker kaugummi lebkuchen',
    tiefkuehl: 'tiefkühl tk pizza eis pommes fischstäbchen eiswürfel',
    getraenke: 'wasser mineralwasser saft apfelsaft orangensaft schorle cola limo limonade fanta sprite bier wein sekt kaffee espresso tee kakao sirup eistee',
    drogerie: 'shampoo duschgel seife zahnpasta zahnbürste deo creme sonnencreme windel rasier rasierer taschentücher watte pflaster tampons binden duschzeug spülung haargel feuchttücher',
    haushalt: 'klopapier toilettenpapier küchenrolle spülmittel waschmittel weichspüler müllbeutel müllsäcke alufolie frischhaltefolie backpapier schwamm schwämme putzmittel reiniger glasreiniger spültabs spülmaschinentabs batterien kerzen glühbirne servietten staubsaugerbeutel',
    tiere: 'hundefutter katzenfutter katzenstreu leckerli tierfutter futter vogelfutter kauknochen',
  };
  const LISTE = Object.entries(WORTE).flatMap(([k, s]) => s.split(' ').map((w) => [w.replace('_', ' '), k]))
    .sort((a, b) => b[0].length - a[0].length);

  function kategorieFuer(name) {
    const n = name.toLowerCase();
    const woerter = n.split(/[^a-zäöüßéèê]+/);
    for (const [w, k] of LISTE) {
      // Kurze Wörter wie "ei", "tk" oder "eis" nur als ganzes Wort, sonst träfe "Reis" auf "Eis"
      if (w.length <= 3 ? woerter.includes(w) : n.includes(w)) return k;
    }
    return 'sonstiges';
  }

  const EINHEIT = 'x|l|liter|ml|kg|g|gramm|stück|stk|packungen|packung|pack|pck|päckchen|flaschen|flasche|dosen|dose|gläser|glas|becher|beutel|bund|kisten|kiste|kasten|kästen|netz|tüten|tüte|rollen|tafeln|tafel|scheiben';
  const MENGE = new RegExp(`^(\\d+(?:[.,/]\\d+)?(?:\\s*(?:${EINHEIT})(?=\\s))?)\\s+(\\S.*)$`, 'i');
  // "2 l Milch" → Menge "2 l", Name "Milch"
  function zerlegen(text) {
    const t = text.trim().replace(/\s+/g, ' ');
    const m = t.match(MENGE);
    return m ? { menge: m[1], name: m[2] } : { menge: '', name: t };
  }

  const zwei = (n) => String(n).padStart(2, '0');
  const datum = (d) => `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
  const alsDatum = (s) => { const [j, m, t] = s.split('-').map(Number); return new Date(j, m - 1, t, 12); };
  function montag(versatz = 0, heute = new Date()) {
    const d = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate(), 12);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * versatz);
    return datum(d);
  }
  function kalenderwoche(mo) {
    const d = alsDatum(mo); d.setDate(d.getDate() + 3); // der Donnerstag bestimmt Jahr und Woche
    const erster = new Date(d.getFullYear(), 0, 1, 12);
    return Math.floor(Math.round((d - erster) / 864e5) / 7) + 1;
  }
  function spanne(mo) {
    const a = alsDatum(mo), b = alsDatum(mo); b.setDate(b.getDate() + 6);
    const lang = (d) => d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
    return `${a.getMonth() === b.getMonth() ? a.getDate() + '.' : lang(a)} – ${lang(b)}`;
  }
  return { KATEGORIEN, kategorieFuer, zerlegen, montag, kalenderwoche, spanne };
})();
if (typeof module !== 'undefined') module.exports = Kern;
