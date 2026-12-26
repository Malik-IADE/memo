/* Mémo : moteur commun des annales (officielles et non officielles).
   Une page d'annale ne contient que ses questions, dans <script type="application/json" id="annale"> :
   { href, titre, periode, ue, title, name?, notes, twoErrors, examTotal, pdf…, cards: [...] }.
   Ce script construit la page, corrige, note, et garde la note pour « Mes notes ». Chargé avant collectives.js
   (envoi de la note) et reprise-annale.js (tentative interrompue), qui lisent la page construite ici.
   La page et le moteur sont gardés séparément hors ligne : rester compatible avec les données déjà publiées. */
(() => {
const DATA=JSON.parse(document.getElementById('annale').textContent);
const [collection,sem]=DATA.href.split('/');
const NF=collection==='annales-nf', semestre=sem.slice(1);
const recueil=`${NF?'Promotion':'Annales'} ${DATA.periode}`;

/* ---------- Ce qui change d'un recueil à l'autre ---------- */
const HORS_BAREME='Les questions signalées « hors barème » sont consultables dans la correction.';
const LIBRES='Les questions ouvertes sont corrigées automatiquement lorsque des critères ont pu être établis. Les autres peuvent être évaluées manuellement après lecture de la correction.';
const RECONSTITUE='<span class="tag-src deduit">Reconstitué</span>', COMPLEMENT='<span class="tag-added">Complément</span>';
const RECTIFIEE={corrige:'Réponse rectifiée'};
const COPIE={...RECTIFIEE,deduit:'Reconstitué',complete:'Copie complétée',copie:'Copie notée au maximum'};
const MODELES={
  'nf-S1':{
    regles:`${HORS_BAREME} Leurs données, leur figure ou leur corrigé sont insuffisants pour attribuer une note. ${LIBRES}`,
    pied:()=>`Source · ${DATA.pdfLabel} · Fonctionne hors connexion.`,
    etiquettes:RECTIFIEE, figure:i=>`Figure ${i} de la question`, dossier:'Dossier',
  },
  'nf-S2':{
    regles:`${HORS_BAREME} La correction précise les limites du sujet ou du corrigé disponible. ${LIBRES}`,
    pied:()=>`Source · ${DATA.pdfLabel} · Fonctionne hors connexion.`,
    etiquettes:RECTIFIEE, figure:i=>`Illustration ou tableau ${i} du sujet`, dossier:'Dossier',
    qroc:true, // « QROC » au lieu de « QUESTION »
  },
  '2013-2015':{
    regles:'Les réponses relevées et les scans figurent sous « Copie de 2013-2015 ». Le corrigé pédagogique intègre des compléments et des rectifications. Les questions ont été reformulées pour être autonomes. La reconnaissance des réponses libres est indicative.',
    pied:()=>`Source · ${DATA.pdf} · Fonctionne hors connexion.`,
    etiquettes:RECTIFIEE, dossier:'Dossier', aEvaluer:'Réponse à évaluer à partir de la copie annotée.',
    copie:true, // réponse relevée sur la copie, dépliable
  },
  '2022-2024':{
    regles:`Les éléments marqués ${COMPLEMENT} complètent la réponse de la copie corrigée. Les corrigés ${RECONSTITUE} sont établis à partir du cours car la copie n’avait pas la note maximale.`,
    pied:()=>`Source · Annales 2022–2024, UE ${DATA.ue}, semestre ${semestre}${DATA.start?`, pages ${DATA.start} à ${DATA.end} du PDF`:''}. Fonctionne hors connexion.`,
    etiquettes:COPIE, dossier:'Cas clinique', aEvaluer:'Réponse à évaluer à partir de la copie annotée.',
    ordreFixe:true,   // propositions dans l'ordre du sujet (les notes peuvent citer une lettre)
    virgule:true,     // la virgule sépare aussi les idées d'une réponse libre
    sansRemarque:true, sansAjustee:true,
  },
  '2023-2025':{ // aussi le modèle des prochaines annales officielles
    regles:`Le corrigé part d’une copie notée par l’école. <span class="tag-src">Corrigé annoté</span> : bonnes réponses indiquées par le correcteur sur la copie. ${RECONSTITUE} : la copie n’avait pas la note maximale et n’était pas annotée, la réponse est établie d’après le cours. ${COMPLEMENT} : élément ajouté à la réponse de la copie. La reconnaissance des réponses libres est indicative.`,
    pied:()=>`Source · ${DATA.pdf} · Fonctionne hors connexion.`,
    etiquettes:{...COPIE,annote:'Corrigé annoté'}, dossier:'Cas clinique',
  },
};
const M=NF?MODELES[`nf-${sem}`]:MODELES[DATA.periode]||MODELES['2023-2025'];
document.body.classList.add(NF?'nf':'officielle',`recueil-${NF?sem:DATA.periode}`);

// Lu par collectives.js et par l'enregistrement de la note.
const INFO=window.MEMO_QUIZ={id:DATA.href.replace(/\.html$/,''),href:DATA.href,collection,sem,ue:DATA.ue,periode:DATA.periode,titre:DATA.titre};

/* ---------- Outils ---------- */
const $=id=>document.getElementById(id);
const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const format=(value,digits=4)=>value.toLocaleString('fr-FR',{maximumFractionDigits:digits});
const close=(a,b)=>Math.abs(a-b)<1e-7;
const round=n=>Math.round(n*10000)/10000;
const LETTRES=[...'ABCDEFGHIJKL'];
const isChoice=q=>q.kind==='QCM'||q.kind==='QCU';
const isOpen=q=>!isChoice(q)&&q.kind!=='context';
const questionLabel=q=>q.kind==='context'?q.title:`${M.qroc&&q.kind==='QUESTION'?'QROC':q.kind} ${q.num}${q.series?' · '+q.series:''}`;

/* ---------- Squelette de la page ---------- */
const lieu=`UE ${DATA.ue} · Semestre ${semestre} · ${recueil}`;
document.title=`${lieu} — ${DATA.title}`;
document.body.insertAdjacentHTML('afterbegin',`<nav id="memo-back"><a href="../../#/${collection}/${sem}/${DATA.ue}">&#8592; Retour à Mémo</a><span>${lieu}</span></nav>
<main>
<header class="hero">
<div class="hero-top"><span class="eyebrow" id="h-eyebrow">École IADE · ${lieu}</span><span class="hero-tag">${NF?recueil:recueil.replace('-','–')}</span></div>
<h1 id="h-title">${escape(DATA.name||DATA.title)}</h1>${DATA.name?`<p>${escape(DATA.title)}</p>`:''}
<p class="hero-sub">Entraînement interactif · réponds à toutes les questions puis valide pour voir la correction détaillée.</p>
<div class="hero-stats" id="h-stats"></div>
<details class="hero-rules"><summary>Barème et fonctionnement</summary><div id="h-rules"></div></details>
</header>
${NF?'<div class="filter-bar" id="topic-control"><label for="topic">Thème</label><select id="topic"><option value="">Tout le programme</option></select></div>':''}
<nav class="nav" aria-label="Navigation du quiz">
<a data-kind="context" href="#section-context" hidden>${M.dossier==='Dossier'?'Dossiers':M.dossier}</a>
<a data-kind="QCM" href="#section-QCM" hidden>QCM</a>
<a data-kind="QCU" href="#section-QCU" hidden>QCU</a>
<a data-kind="open" href="#section-QROC" hidden>Questions ouvertes</a>
<a href="#submit">Corriger</a>
</nav>
<div class="progress"><span id="progress" aria-live="polite"></span><span id="mode"></span></div>
<progress id="bar" class="question-progress" max="10" value="0" aria-label="Questions renseignées"></progress>
<section id="results" class="scorebox" hidden tabindex="-1" aria-label="Résultat">
<div class="score" id="score"></div><p id="summary"></p><p id="manual-summary" aria-live="polite"></p>
<div class="actions"><button id="reset" type="button">Tout recommencer</button><button id="retry" class="secondary" type="button">Reprendre les questions imparfaites ou à vérifier</button></div></section>
<div class="filter-bar" id="filters" hidden><label for="filter">Afficher</label>
<select id="filter"><option value="all">Toutes les questions</option><option value="imperfect">Imparfaites ou à vérifier</option></select></div>
<form id="quiz" novalidate><div id="cards"></div><p class="notice" id="message" role="status"></p><div class="actions"><button type="submit" id="submit">Valider et voir les réponses</button></div></form>
<footer id="h-footer"></footer>
</main>`);

const realCards=DATA.cards.filter(q=>q.kind!=='context');
const nCh=realCards.filter(isChoice).length;
const nPts=Math.round(realCards.reduce((s,q)=>s+(q.points??1),0)*100)/100;
$('h-stats').innerHTML=[[realCards.length,'questions'],[nCh,'QCM / QCU'],[realCards.length-nCh,'questions ouvertes'],[nPts.toLocaleString('fr-FR'),'points au barème']]
  .filter(([n])=>n!==0).map(([n,t])=>`<div class="hero-stat"><b>${n}</b><span>${t}</span></div>`).join('');
$('h-rules').innerHTML=`<p>QCM sur 1 point : une erreur ou un oubli = 0,5 point${DATA.twoErrors?`, deux erreurs ou oublis = ${String(DATA.twoErrors).replace('.',',')} point`:''}, au-delà 0. QCU sur 1 point.</p><p>Questions ouvertes : ta réponse est comparée aux éléments attendus. Si la détection n’a pas reconnu une bonne idée, clique sur <b>Valider cet élément</b> ou choisis une évaluation manuelle.</p><p>${M.regles}</p>${M.sansRemarque||!DATA.notes[0]?'':`<p>${escape(DATA.notes[0])}</p>`}`;
$('h-footer').textContent=M.pied();

// La barre « Retour à Mémo » reste en haut : la navigation du quiz se colle juste dessous.
const barre=$('memo-back'), navQuiz=document.querySelector('nav.nav');
function placer() {
  const h=barre.offsetHeight;
  navQuiz.style.top=`${h}px`;
  document.documentElement.style.scrollPaddingTop=`${h+navQuiz.offsetHeight+8}px`;
}

/* ---------- Réponses libres : éléments attendus reconnus dans le texte ---------- */
const normalize=text=>text.normalize('NFKC').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .toLowerCase().replace(/œ/g,'oe').replace(/æ/g,'ae').replace(/[’']/g,' ').replace(/(\d),(?=\d)/g,'$1.').trim();
const COUPURE=M.virgule?/[;!?\n,]+|\.(?!\d)|\b(?:mais|cependant|pourtant)\b/:/[;!?\n]+|\.(?!\d)|\b(?:mais|cependant|pourtant)\b/;
function rubricAnalysis(raw,criteria) {
  const input=normalize(raw);
  const clauses=input.split(COUPURE).map(s=>s.trim()).filter(Boolean);
  return criteria.map(criterion=>{
    const yes=new RegExp(criterion.yes.trim(),'i');
    const bad=criterion.bad?new RegExp(criterion.bad,'i'):null;
    const conflict=bad&&clauses.find(clause=>bad.test(clause));
    // « scope » : la réponse entière, ligne par ligne, ou (par défaut) idée par idée.
    const units=criterion.scope==='answer'?[input.replace(/\s+/g,' ')]:criterion.scope==='line'?input.split(/\n+/):clauses;
    const matches=units.filter(clause=>yes.test(clause));
    const negated=!criterion.allowNegation&&matches.find(clause=>
      /^(?:\w+\s+){0,5}(?:pas|aucun|aucune|non|jamais)\b|\bn\s+est\s+pas\b/.test(clause));
    const evidence=conflict||negated||matches[0]||'';
    const status=conflict||negated?'ambiguous':matches.length?'recognized':'missing';
    return {...criterion,status,evidence,override:null};
  });
}
function analysisPoints(grade) {
  const recognized=grade.analysis.filter(c=>c.override??(c.status==='recognized'));
  const earned=round(recognized.reduce((sum,c)=>sum+c.weight,0));
  return grade.allOrNothing&&!close(earned,grade.autoMax)?0:earned;
}

/* ---------- Points d'une question : automatiques, ou évalués à la main ---------- */
const EVALUATIONS=[['','À évaluer'],['correct','Correcte'],['partial','Partielle'],['review','À revoir · 0 point']];
function assessed(grade) {
  if(grade.full!=null) {
    if(grade.review==='blank'||grade.review==='review') return {score:0,max:grade.full};
    if(grade.review==='correct') return {score:grade.full,max:grade.full};
    if(grade.review==='partial'&&grade.manualPoints!=null) return {score:grade.manualPoints,max:grade.full};
  }
  return {score:grade.analysis?analysisPoints(grade):grade.autoScore,max:grade.autoMax};
}
function pointsEntry(q,grade) {
  const value=grade.manualPoints??'';
  const hidden=grade.review!=='partial'?' hidden':'';
  return `<label data-partial="${q.id}"${hidden}>Points attribués sur ${format(grade.full)} <input data-points="${q.id}" type="number" inputmode="decimal" min="0" max="${grade.full}" step="any" value="${value}"></label>`;
}
function assessmentControls(q,grade) {
  if(grade.review==='blank') return '<p class="small">Sans réponse.</p>';
  const partial=!q.allOrNothing;
  const options=EVALUATIONS.filter(([key])=>partial||key!=='partial')
    .map(([key,label])=>`<option value="${key}"${key===grade.review?' selected':''}>${!key&&grade.analysis?'Selon l’analyse automatique':label}</option>`).join('');
  return `<div class="self-assessment"><label for="review-${q.id}">Évalue ta réponse</label><select id="review-${q.id}" data-review="${q.id}">${options}</select>${grade.full!=null&&partial?pointsEntry(q,grade):''}</div>`;
}
function rubricPanel(q,grade) {
  if(!grade.analysis) return `<p class="small">${M.aEvaluer||'Évalue ta réponse à partir des éléments du corrigé.'}${q.allOrNothing?' Barème tout ou rien.':''}</p>`;
  const status={recognized:'Reconnu',missing:'À compléter',ambiguous:'À vérifier'};
  const items=grade.analysis.map((c,i)=>{
    const description=c.override===null?status[c.status]:c.override?'Validé manuellement':'Retiré manuellement';
    const evidence=c.evidence?`<span class="evidence">${escape(c.evidence.slice(0,180))}</span>`:'';
    const button=grade.review==='blank'?'':`<button type="button" data-criterion="${q.id}:${i}">${c.override!==null?'Rétablir l’analyse':c.status==='recognized'?'Retirer cet élément':'Valider cet élément'}</button>`;
    return `<div class="criterion"><span class="badge ${c.status==='recognized'?'':'missing'}">${description}</span><strong>${escape(c.label)}</strong> · ${format(c.weight)} pt${evidence}${button}</div>`;
  }).join('');
  return `<div id="analysis-${q.id}"><strong>Analyse automatique · ${format(analysisPoints(grade))} / ${format(grade.autoMax)} points${grade.full>grade.autoMax?' vérifiables':''}</strong>${grade.allOrNothing?'<p class="small">Barème tout ou rien pour cette question.</p>':''}${items}</div>`;
}
function compute(q,answers) {
  if(!q.correct) return {autoMax:0,autoScore:0};
  const errors=LETTRES.slice(0,q.options.length).filter(l=>answers.includes(l)!==q.correct.includes(l)).length;
  const points=q.kind==='QCU'?Number(errors===0):answers.length===0?0:[1,.5,DATA.twoErrors][errors]??0;
  return {autoMax:1,autoScore:points};
}

/* ---------- Affichage des questions ---------- */
// Chemin depuis la racine du site (« annales/images/… ») ; en base64 dans les pages gardées hors ligne avant la v145.
// Pas de « loading=lazy » : toutes les images arrivent avec la page, donc restent disponibles hors ligne.
const figure=(src,alt)=>`<img src="${/^\/9j\//.test(src)?'data:image/jpeg;base64,'+src:'../../'+escape(src)}" class="question-figure" alt="${escape(alt)}">`;
function prompt(q) {
  const figures=NF?(q.figures||[]).map((id,i)=>figure(DATA.figures[id],M.figure(i+1))):q.figure_img?[figure(q.figure_img,q.figure_alt||'Figure de la question')]:[];
  return `<h2 class="question-stem">${escape(q.title)}</h2>${q.text?`<p class="context-text">${escape(q.text)}</p>`:''}${figures.length?`<div class="q-figure">${figures.join('')}</div>`:''}${q.instruction?`<p class="small">${escape(q.instruction)}</p>`:''}${q.table?`<div class="prompt-table">${q.table.map(cell=>`<span>${escape(cell)}</span>`).join('')}</div>`:''}`;
}
function fields(q) {
  if(!isChoice(q)) return `<div class="field"><textarea id="answer-${q.id}" aria-labelledby="title-${q.id}" rows="5" placeholder="Ta réponse…"></textarea></div>`;
  const [groupe,type]=q.kind==='QCU'?['radiogroup','radio']:['group','checkbox'];
  return `<div class="choices written-choices" role="${groupe}" aria-labelledby="title-${q.id}">${q.options.map((texte,i)=>`<label class="option" id="option-${q.id}-${LETTRES[i]}"><input type="${type}" name="${q.id}" value="${LETTRES[i]}"><span><strong>${LETTRES[i]}</strong> · ${escape(texte)}<small></small></span></label>`).join('')}</div>`;
}
function bareme(q) {
  if(q.kind==='context') return M.dossier;
  if(NF) return `${q.ungraded?'Hors barème':format(q.points)+' pt'} · ${escape(q.session)} · PDF p. ${q.page}`;
  return `${q.points==null?'':format(q.points)+' pt · '}PDF p. ${q.page}`;
}
function render() {
  $('cards').innerHTML=active.map((q,index)=>{
    const anchor=active.findIndex(card=>card.kind===q.kind)===index?` id="section-${q.kind}"`:'';
    return `<section class="card"${anchor} data-card="${q.id}"><div class="meta"><strong id="title-${q.id}">${escape(questionLabel(q))}</strong><span>${bareme(q)}</span></div>${prompt(q)}${q.kind==='context'?'':fields(q)+`<div class="feedback" id="feedback-${q.id}" hidden></div>`}</section>`;
  }).join('');
  for(const link of document.querySelectorAll('[data-kind]')) {
    const kind=link.dataset.kind;
    const premiere=active.find(q=>kind==='open'?isOpen(q):q.kind===kind);
    link.hidden=!premiere;
    if(premiere) link.hash='section-'+premiere.kind;
  }
}

/* ---------- Correction ---------- */
const srcTag=q=>M.etiquettes[q.source]?`<span class="tag-src${['deduit','corrige'].includes(q.source)?' deduit':''}">${M.etiquettes[q.source]}</span>`:'';
const noteDe=q=>q.note?`<p class="answer-note">${escape(q.note)}</p>`:'';
function answerBox(q) {
  if(!q.answer) return '';
  const items=[].concat(q.answer).map(a=>a.startsWith('+')
    ?`<li class="added">${escape(a.replace(/^\+\s*/,''))}${COMPLEMENT}</li>`:`<li>${escape(a)}</li>`).join('');
  return `<div class="answer-key"><h3>Correction ${srcTag(q)}</h3><ul>${items}</ul>${noteDe(q)}</div>`;
}
function sources(q) {
  if(!q.refs?.length) return '';
  const page=url=>{const p=url.match(/#page=(\d+)/); return p?`, p. ${p[1]}`:'';};
  return `<ul class="small">${q.refs.map(([label,url])=>`<li>${/^https?:\/\//.test(url)?`<a href="${escape(url)}" target="_blank" rel="noopener">${escape(label)}</a>`:escape(label)+page(url)}</li>`).join('')}</ul>`;
}
/** Réponse relevée sur la copie de 2013-2015 (dépliable). */
function copie(q) {
  if(!M.copie) return '';
  const contenu=q.copy?`<p>${escape(q.copy)}</p>`:q.marked.length?`<ul>${q.marked.map(item=>`<li>${escape(item)}</li>`).join('')}</ul>`:'<p>Aucun choix lisible sur la copie.</p>';
  return `<details class="source-copy"><summary>Copie de 2013-2015 · réponse</summary>${contenu}</details>`;
}
const origine=q=>NF?`<p class="small source-line">PDF de la promotion · p. ${q.page} · Recueil d’origine · p. ${q.sourcePage} · ${escape(q.session)} · ${escape(q.topic)}</p>`
  :`<p class="small">Page ${q.page} du PDF source.</p>`;
const prudence=q=>q.caution?`<p class="notice">${escape(q.caution)} <a href="https://www.glasgowcomascale.org/downloads/GCS-Assessment-Aid-English.pdf">Grille Glasgow</a></p>`:'';
function feedbackOuverte(q,grade) {
  const evaluation=q.ungraded?'<p class="small">Question hors barème.</p>':rubricPanel(q,grade)+prudence(q)+assessmentControls(q,grade);
  return answerBox(q)+sources(q)+copie(q)+evaluation+origine(q);
}
function feedbackChoix(q,grade) {
  const lettres=(q.correct||'').split('');
  const points=q.ungraded?'Hors barème':`${format(grade.autoScore)} / 1 point`;
  const pluriel=lettres.length>1?'s':'';
  // Non officielles : le texte des bonnes réponses ; officielles : leurs lettres.
  const cle=NF?`<h3>${[q.ungraded?'Éléments pour vérifier':'Correction',srcTag(q)].filter(Boolean).join(' ')}</h3>${lettres.length?`<ul class="correct-options">${lettres.map(l=>`<li>${escape(q.options[LETTRES.indexOf(l)])}</li>`).join('')}</ul>`:''}`
    :`<h3>Correction ${srcTag(q)}</h3><div class="key-letters">Bonne${pluriel} réponse${pluriel} · ${lettres.join(', ')}</div>`;
  const precisions=q.optionNotes?.length?`<div class="answer-key"><h3>Précisions du corrigé</h3><ul>${q.optionNotes.map(([option,note])=>`<li><strong>${escape(option)}</strong><br>${escape(note)}</li>`).join('')}</ul></div>`:'';
  return `<strong>${points}</strong><div class="answer-key">${cle}${noteDe(q)}</div>${precisions}${sources(q)}${copie(q)}${origine(q)}`;
}
function response(q) {
  return isChoice(q)?[...form.querySelectorAll(`[name="${q.id}"]:checked`)].map(input=>input.value):$(`answer-${q.id}`).value.trim();
}
function correction(q) {
  const given=response(q);
  const grade={full:q.points,autoMax:0,autoScore:0,ungraded:q.ungraded};
  if(isChoice(q)) {
    Object.assign(grade,compute(q,given));
    if(!q.correct) grade.review=given.length?'':'blank';
    for(const letter of LETTRES.slice(0,q.options.length)) {
      const row=$(`option-${q.id}-${letter}`);
      row.querySelector('input').disabled=true;
      if(!q.correct) continue;
      const checked=given.includes(letter), good=q.correct.includes(letter);
      row.classList.add(good?checked?'right':'missed':checked?'wrong':'unused');
      row.querySelector('small').textContent=good?checked?'Validée':'Oubliée':checked?'Fausse':'';
    }
  } else {
    $(`answer-${q.id}`).readOnly=true;
    grade.review=given?'':'blank';
    if(!q.ungraded&&q.criteria?.length) {
      grade.analysis=rubricAnalysis(given,q.criteria);
      grade.autoMax=round(q.criteria.reduce((sum,c)=>sum+c.weight,0));
      grade.allOrNothing=q.allOrNothing;
    }
  }
  grades.set(q.id,grade);
  const panel=$(`feedback-${q.id}`);
  panel.hidden=false;
  panel.innerHTML=isOpen(q)?feedbackOuverte(q,grade):feedbackChoix(q,grade);
}

/* ---------- Note, filtre et déroulé ---------- */
let active, grades, locked, confirmed, targeted;
const form=$('quiz');
const theme=$('topic'); // non officielles seulement
function isComplete(grade) {
  const {score,max}=assessed(grade);
  return !grade.ungraded&&(grade.review==='correct'||(grade.full!=null&&close(max,grade.full)&&close(score,max)));
}
function progress() {
  const current=active.filter(q=>q.kind!=='context');
  const count=current.filter(q=>response(q).length>0).length;
  $('progress').textContent=`${count} / ${current.length} questions renseignées`;
  $('bar').max=current.length;
  $('bar').value=count;
}
function applyFilter() {
  const filter=$('filter').value==='imperfect';
  for(const q of active) {
    const grade=grades.get(q.id);
    form.querySelector(`[data-card="${q.id}"]`).hidden=filter&&Boolean(grade)&&isComplete(grade);
  }
}
function tally() {
  const list=[...grades.values()];
  const points=list.map(assessed);
  const sum=round(points.reduce((acc,g)=>acc+g.score,0));
  const max=round(points.reduce((acc,g)=>acc+g.max,0));
  const available=round(list.reduce((acc,g)=>acc+(g.full??0),0));
  // Officielles : le total du sujet compte aussi ce qui n'a pas pu être retranscrit.
  const paper=NF||targeted?available:DATA.examTotal??available;
  const remaining=Math.max(0,round(paper-max));
  $('score').textContent=max>0?`${format(20*sum/max,2)} / 20`:'Note sur 20 à établir';
  $('summary').textContent=max>0
    ?`${format(sum)} / ${format(max)} points évalués.${remaining>0?` Note provisoire · ${format(remaining)} points du barème restent à évaluer.`:''}`
    :'Aucun point évaluable automatiquement ou manuellement pour l’instant.';
  const ajustee=list.some(g=>g.review&&g.review!=='blank'||g.analysis?.some(c=>c.override!==null));
  if(ajustee&&!M.sansAjustee) $('summary').textContent+=' Note ajustée.';
  const incomplete=list.filter((g,i)=>g.full!=null&&g.full>points[i].max).length;
  $('manual-summary').textContent=incomplete?`Complète la correction manuelle pour ${incomplete} question${incomplete===1?'':'s'}.`:'';
  $('retry').disabled=list.every(g=>g.ungraded||isComplete(g));
  applyFilter();
}
function submit() {
  if(locked) return;
  const current=active.filter(q=>q.kind!=='context');
  const missing=current.filter(q=>!q.ungraded&&!response(q).length).length;
  if(missing&&!confirmed) {
    $('message').textContent=`${missing} question(s) sans réponse. Clique de nouveau pour corriger la tentative.`;
    confirmed=true;
    return;
  }
  locked=true;
  current.forEach(correction);
  $('results').hidden=false;
  $('filters').hidden=false;
  $('submit').hidden=true;
  $('mode').textContent='Corrigé';
  $('message').textContent='';
  tally();
  $('results').focus();
  $('results').scrollIntoView({block:'start'});
}
/** Propositions mélangées à chaque départ, sauf ordre imposé par la question ou le recueil. */
function shuffledCard(q) {
  if(!isChoice(q)||q.fixed||M.ordreFixe) return q;
  const indexes=q.options.map((_,i)=>i);
  for(let i=indexes.length-1;i>0;i--) {
    const j=Math.floor(Math.random()*(i+1));
    [indexes[i],indexes[j]]=[indexes[j],indexes[i]];
  }
  const correct=indexes.map((index,i)=>q.correct?.includes(LETTRES[index])?LETTRES[i]:'').join('');
  return {...q,options:indexes.map(i=>q.options[i]),correct};
}
function start(retry=false) {
  const keep=retry?new Set([...grades].filter(([,g])=>!g.ungraded&&!isComplete(g)).map(([id])=>id)):null;
  targeted=retry;
  active=DATA.cards.filter(q=>(!theme?.value||q.topic===theme.value)&&(!keep||q.kind==='context'||keep.has(q.id))).map(shuffledCard);
  grades=new Map();
  locked=false;
  confirmed=false;
  $('results').hidden=true;
  $('filters').hidden=true;
  $('submit').hidden=false;
  $('message').textContent='';
  $('mode').textContent=retry?'Reprise ciblée':'Entraînement';
  $('filter').value='all';
  render();
  progress();
  if(retry) window.scrollTo(0,0);
}
form.addEventListener('submit',e=>{e.preventDefault(); submit();});
form.addEventListener('input',()=>{if(locked)return; confirmed=false; $('message').textContent=''; progress();});
form.addEventListener('change',event=>{
  const field=event.target.closest('[data-review],[data-points]');
  if(!locked||!field) return;
  const id=field.dataset.review??field.dataset.points;
  const grade=grades.get(id);
  if(field.hasAttribute('data-review')) {
    grade.review=field.value;
    const partial=form.querySelector(`[data-partial="${id}"]`);
    if(partial) partial.hidden=field.value!=='partial';
  } else {
    const value=field.value===''?null:Number(field.value);
    grade.manualPoints=Number.isFinite(value)&&value>=0&&value<=grade.full?value:null;
  }
  tally();
});
form.addEventListener('click',event=>{
  const criterion=event.target.closest('[data-criterion]');
  if(!locked||!criterion) return;
  const [id,index]=criterion.dataset.criterion.split(':');
  const grade=grades.get(id), item=grade.analysis[Number(index)];
  item.override=item.override===null?item.status!=='recognized':null;
  $('analysis-'+id).outerHTML=rubricPanel(active.find(card=>card.id===id),grade);
  form.querySelector(`[data-criterion="${id}:${index}"]`)?.focus({preventScroll:true});
  tally();
});
$('filter').addEventListener('change',applyFilter);
$('reset').addEventListener('click',()=>{start(); window.scrollTo(0,0);});
$('retry').addEventListener('click',()=>start(true));
if(theme) {
  for(const topic of new Set(DATA.cards.map(q=>q.topic))) theme.add(new Option(topic,topic));
  theme.addEventListener('change',()=>start());
}
start();
placer();
addEventListener('resize',placer);
addEventListener('load',placer);

/* ---------- Note gardée pour « Mes notes » ---------- */
// Une ligne par correction ; si la note est ajustée à la main ensuite, la ligne en cours est mise à jour.
const CLE='memo-resultats';
let tentative=null;
function lire() { try { return JSON.parse(localStorage.getItem(CLE))||[]; } catch { return []; } }
function enregistrer() {
  if($('results').hidden) return;
  const m=$('score').textContent.match(/([\d\s]+(?:,\d+)?)\s*\/\s*20/);
  if(!m) return;
  const liste=lire();
  let ligne=tentative&&liste.find(x=>x.cle===tentative);
  if(!ligne) {
    tentative=`${INFO.id}#${Date.now()}`;
    ligne={cle:tentative,...INFO};
    liste.push(ligne);
  }
  ligne.note=Math.round(parseFloat(m[1].replace(/\s/g,'').replace(',','.'))*100)/100;
  ligne.date=new Date().toISOString();
  try { localStorage.setItem(CLE,JSON.stringify(liste.slice(-300))); } catch {}
}
new MutationObserver(enregistrer).observe($('score'),{childList:true,characterData:true,subtree:true});
new MutationObserver(enregistrer).observe($('results'),{attributes:true,attributeFilter:['hidden']});
$('reset').addEventListener('click',()=>{tentative=null;}); // la prochaine correction est une nouvelle tentative

/* ---------- Statistiques de visite anonymes (GoatCounter, sans cookies) ---------- */
const compteur=document.createElement('script');
compteur.src='../../js/count.js';
compteur.dataset.goatcounter='https://memo-iade.goatcounter.com/count';
compteur.dataset.goatcounterSettings=JSON.stringify({path:`/${collection}/${sem}/${DATA.ue}-${DATA.periode}`,title:`Annales ${NF?'non officielles ':''}${DATA.periode} UE ${DATA.ue} ${sem}`});
document.body.append(compteur);
})();
