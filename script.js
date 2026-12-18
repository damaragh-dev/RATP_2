
// Adresse du serveur de votre équipe
// Ce serveur récupère les données de l'API PRIM.
const URL_API = "/api/ligne";

let passages = [];
let chargement = false;
let signaturePlan = "";
let signatureTrajet = "";
const elementsStations = new Map();
let positionsPlan = [];
let impactsPlan = {stations:[],segments:[]};
let donneesTempsPlan = {};

// Défilement uniquement si plus de huit stations sont à afficher.
const LIMITE_STATIONS = 8;
const PAUSE_PLAN = 6500;
const PAUSE_TERMINUS = 10000;
const mouvementReduit = window.matchMedia("(prefers-reduced-motion: reduce)");
let defilementActif = false;
let minuteriePlan;



// Récupération des données
async function charger() {
  if (chargement) return;
  chargement = true;
  try {
    const reponse = await fetch(
      `${URL_API}?station=${encodeURIComponent(station)}&direction=${encodeURIComponent(direction)}`
    );

    const donnees = await reponse.json();
    if (!reponse.ok) {
      throw new Error(donnees.erreur || `Erreur serveur : ${reponse.status}`);
    }

    // Vérification des données reçues
    if (!donnees.ligne || !Array.isArray(donnees.stations)) {
      throw new Error("Format des données incorrect");
    }

    // Informations de la ligne
    appliquerLigne(donnees.ligne);
    $("direction").textContent = donnees.direction || "Direction inconnue";

    // Prochains passages
    passages = (donnees.prochains || [])
      .map((date) => new Date(date))
      .filter((date) => !isNaN(date.getTime()))
      .sort((a, b) => a - b);

    // Plan de la ligne
    afficherStations(donnees.stations);
    afficherInformationsPlan(donnees);

    // Informations trafic
    afficherTrafic(donnees.perturbations || []);


    actualiserHeure();

  } catch (erreur) {
    console.error("Erreur de récupération :", erreur);

    passages = [];

    $("premier").textContent = "—";
    $("suivant").textContent = "—";

    afficherStations([]);
    afficherInformationsPlan({});
    $("direction").textContent = direction;
    afficherTrafic([{ message: erreur.message || "Information momentanément indisponible" }]);
  } finally {
    chargement = false;
  }
}


function creerCorrespondances(station) {
  const donnees = Array.isArray(station.correspondances) ? station.correspondances : [];
  if (!donnees.length) return null;
  const conteneur = document.createElement("div");
  conteneur.className = "correspondances";
  conteneur.setAttribute("aria-label", "Correspondances à " + station.nom);
  // Flux commun : pas de préfixe visuel RER ou Train ni de rangée vide.
  const groupe = document.createElement("div");
  groupe.className = "groupe-transports";
  groupe.append(...donnees.map(creerPastille));
  conteneur.append(groupe);
  return conteneur;
}

function creerStation(station, index, total) {
  // Accepte l'ancien format texte, mais n'invente aucune correspondance.
  if (typeof station === "string") station = { nom: station };
  const nom = station.nom;
  const li = document.createElement("li");
  li.className = "station";
  if (index === 0) {
    li.classList.add("actuelle");
    li.setAttribute("aria-current", "location");
  }
  if (index === total - 1) {
    li.classList.add("terminus");
    li.setAttribute("aria-label", nom + ", terminus");
  }

  const texte = document.createElement("span");
  texte.className = "nom";
  texte.textContent = nom;
  const rond = document.createElement("span");
  rond.className = "rond";
  rond.setAttribute("aria-hidden", "true");
  li.append(texte, rond);

  // Les éléments variables restent dans le DOM : mise à jour sans remettre
  // le plan défilant à zéro à chaque réponse.
  const segment = document.createElement("span");
  segment.className = "segment-etat";
  segment.hidden = true;
  const trains = document.createElement("div");
  trains.className = "trains-segment";
  trains.hidden = true;
  const details = document.createElement("div");
  details.className = "details-arret";
  const duree = document.createElement("span");
  duree.className = "temps-trajet";
  duree.hidden = true;
  details.append(duree);
  const correspondances = creerCorrespondances(station);
  if (correspondances) details.append(correspondances);
  li.append(segment, trains, details);
  elementsStations.set(station.id || nom, {li,segment,trains,duree,nom,index});
  return li;
}

// Une seule ligne : fixe jusqu'à 8 stations, défilante au-delà.
// Le rafraîchissement des horaires ne recrée pas le plan si le trajet est identique.
function afficherStations(noms) {
  const signature = JSON.stringify(noms);
  if (signature === signaturePlan) return;
  signaturePlan = signature;
  const trajet = JSON.stringify(noms.map(s => typeof s === "string" ? s : s.id || s.nom));
  const conserver = trajet === signatureTrajet;
  signatureTrajet = trajet;
  clearTimeout(minuteriePlan);

  const plan = $("stations");
  const cadre = $("plan-fenetre");
  const ligne = $("ligne");
  defilementActif = noms.length > LIMITE_STATIONS;

  plan.classList.toggle("defilant", defilementActif);
  $("plan-entete").hidden = !defilementActif;
  $("progression-plan").hidden = !defilementActif;
  $("plan-vide").hidden = noms.length > 0;
  cadre.hidden = noms.length === 0;
  cadre.setAttribute("tabindex", defilementActif ? "0" : "-1");
  ligne.style.setProperty("--nb-stations", Math.max(1, noms.length));

  elementsStations.clear();
  ligne.replaceChildren(...noms.map((nom, i) => creerStation(nom, i, noms.length)));
  if (!conserver) cadre.scrollLeft = 0;
  ajusterPlan(conserver);

  if (defilementActif) programmerPlan(PAUSE_PLAN);
}

function actualiserLegende() {
  const ids = ["legende-ralenti","legende-interrompu","legende-fermee","position-info","approche-info"];
  $("plan-legende").hidden = !ids.some(id=>!$(id).hidden);
}

function afficherInformationsPlan(data) {
  donneesTempsPlan=data;
  impactsPlan=data.impacts||{stations:[],segments:[]};
  const impactsStations=new Map((impactsPlan.stations||[]).map(d=>[d.id,d.etat]));
  const segments=new Map((impactsPlan.segments||[]).map(d=>[d.de,d.etat]));
  for(const [id,el] of elementsStations) {
    const etat=impactsStations.get(id), segment=segments.get(id);
    el.li.classList.toggle("arret-ralenti",etat==="ralenti");
    el.li.classList.toggle("non-desservie",etat==="non-desservie");
    el.segment.hidden=!["ralenti","interrompu"].includes(segment);
    el.segment.classList.toggle("ralenti",segment==="ralenti");
    el.segment.classList.toggle("interrompu",segment==="interrompu");
  }
  $("legende-ralenti").hidden=![...segments.values(),...impactsStations.values()].includes("ralenti");
  $("legende-interrompu").hidden=![...segments.values()].includes("interrompu");
  $("legende-fermee").hidden=![...impactsStations.values()].includes("non-desservie");
  positionsPlan=(data.positions||[]).filter(p=>
    segments.get(p.de)!=="interrompu" && impactsStations.get(p.vers)!=="non-desservie");
  actualiserTempsTrajet();
  actualiserPositions();
  actualiserLegende();
}

// Temps total jusqu'à destination, pas un écart entre deux arrêts.
// Chaque seconde, choisir la même course que dans le premier bloc du bandeau.
// Quand elle est passée, passer à la suivante sans réutiliser ses horaires.
function actualiserTempsTrajet(maintenant=Date.now()) {
  const data=donneesTempsPlan;
  const prochain=passages.find(date=>date.getTime()-maintenant>-20000);
  const trajet=prochain&&data.trajets?.find(t=>Date.parse(t.depart)===prochain.getTime());
  // Compatibilité avec une ancienne réponse qui ne contenait que durees.
  const ancienFormat=!Array.isArray(data.trajets);
  const legacy=ancienFormat&&prochain&&prochain.getTime()===passages[0]?.getTime();
  const secours=data.dureesTheoriques||(data.sourceDurees==="theorique"?data.durees:[])||[];
  const donnees=trajet?.durees||(legacy?data.durees:secours)||[];
  const source=trajet?trajet.sourceDurees:legacy?data.sourceDurees:secours.length?"theorique":null;
  const attenteIncluse=!!prochain;
  const attenteSecondes=prochain?Math.max(0,(prochain.getTime()-maintenant)/1000):0;
  const durees=new Map(donnees.map(d=>[d.id,Number.isFinite(d.secondes)?d.secondes:d.minutes*60]));
  const nonDesservis=new Set(trajet?.nonDesservis||[]);
  const impactsStations=new Map((impactsPlan.stations||[]).map(d=>[d.id,d.etat]));
  const segments=new Map((impactsPlan.segments||[]).map(d=>[d.de,d.etat]));
  let trajetInterrompu=false,trajetPerturbe=false,dureesVisibles=0;
  const afficheTemps=elementsStations.size>1;
  for(const [id,el] of elementsStations) {
    const etat=impactsStations.get(id), segment=segments.get(id);
    if(etat==="ralenti")trajetPerturbe=true;
    if(el.index===0&&etat==="non-desservie")trajetInterrompu=true;
    const secondes=durees.get(id);
    const interdit=trajetInterrompu||etat==="non-desservie"||nonDesservis.has(id);
    const visible=el.index>0&&Number.isFinite(secondes)&&secondes>0&&!interdit;
    const min=visible?Math.max(1,Math.ceil((secondes+attenteSecondes)/60)):null;
    el.duree.hidden=!afficheTemps;
    el.duree.textContent=visible?min+" min":"—";
    el.duree.classList.toggle("temps-perturbe",trajetPerturbe||interdit);
    el.duree.classList.toggle("temps-indisponible",!visible&&!interdit);
    el.duree.setAttribute("aria-label",visible?
      (attenteIncluse?"Arrivée estimée dans ":"Temps à bord estimé : ")+min+" minutes":
      interdit?"Trajet ou arrêt non desservi":"Temps indisponible");
    if(visible)dureesVisibles++;
    if(segment==="ralenti"||segment==="interrompu")trajetPerturbe=true;
    if(segment==="interrompu")trajetInterrompu=true;
  }
  const stationActuelle=elementsStations.values().next().value?.nom||station;
  $("plan-entete").hidden=!(afficheTemps||defilementActif);
  $("titre-plan").textContent=afficheTemps?"Temps jusqu'aux stations depuis "+stationActuelle:"Stations jusqu'au terminus";
  $("durees-info").hidden=!afficheTemps;
  $("durees-info").textContent=!dureesVisibles?"Temps momentanément indisponibles":
    attenteIncluse?(source==="theorique"?"Attente incluse · trajet théorique":"Attente incluse · arrivée estimée"):
      "Temps à bord estimé · hors attente";
}
function actualiserPositions() {
  const maintenant=Date.now();
  const groupes=new Map();
  let approche=null;
  for(const p of positionsPlan) {
    const depart=Date.parse(p.depart),arrivee=Date.parse(p.arrivee);
    if(!Number.isFinite(depart)||!Number.isFinite(arrivee)||maintenant<depart||maintenant>=arrivee)continue;
    const progression=(maintenant-depart)/(arrivee-depart);
    const debut=elementsStations.get(p.de),fin=elementsStations.get(p.vers);
    if(debut&&fin&&fin.index===debut.index+1) {
      // Ne pas faire chevaucher le pictogramme avec les cercles des stations.
      if(progression<.12||progression>.88)continue;
      if(!groupes.has(p.de))groupes.set(p.de,[]);
      groupes.get(p.de).push({p,progression});
    } else if(!debut&&fin?.index===0&&!approche) approche=p;
  }
  for(const [id,el] of elementsStations) {
    const pos=groupes.get(id)||[];
    el.trains.hidden=!pos.length;
    el.trains.replaceChildren(...pos.map(({p,progression})=>{
      const icone=document.createElement("span");
      icone.className="train-estime";
      icone.style.setProperty("--position",progression*100+"%");
      icone.setAttribute("role","img");
      icone.setAttribute("title","Position estimée entre "+p.deNom+" et "+p.versNom);
      icone.setAttribute("aria-label","Position estimée entre "+p.deNom+" et "+p.versNom);
      return icone;
    }));
  }
  $("position-info").hidden=!groupes.size;
  $("approche-info").hidden=!approche;
  $("approche-info").textContent=approche?"Train estimé entre "+approche.deNom+" et "+approche.versNom:"";
  actualiserLegende();
}

function maximumPlan() {
  const cadre = $("plan-fenetre");
  return Math.max(0, cadre.scrollWidth - cadre.clientWidth);
}

// Ajuster la taille des stations et la réserve de fin de ligne : tous les
// noms restent inclinés, le dernier est lisible même lorsqu'il est long.
function ajusterPlan(conserverPosition = true) {
  const plan = $("stations");
  const cadre = $("plan-fenetre");
  const ligne = $("ligne");
  if (!ligne.children.length) return;

  const ancienMaximum = maximumPlan();
  const proportion = conserverPosition && ancienMaximum > 0
    ? Math.max(0, Math.min(1, cadre.scrollLeft / ancienMaximum)) : 0;

  if (defilementActif && cadre.clientWidth > 0) {
    // Huit emplacements environ dans la fenêtre ; les autres restent à droite.
    const pas = cadre.clientWidth / LIMITE_STATIONS;
    ligne.style.setProperty("--pas-defilant", pas + "px");
    ligne.style.setProperty("--fin-defilant", Math.ceil(pas * 1.15) + "px");
  }

  const zone = plan.getBoundingClientRect();
  const rectLigne = ligne.getBoundingClientRect();
  const noms = [...ligne.querySelectorAll(".nom")];

  for (const nom of noms) {
    nom.style.setProperty("--echelle-nom", 1);
    const rect = nom.getBoundingClientRect();
    if (rect.height && rect.width) {
      const disponibleH = Math.max(1, rect.bottom - rectLigne.top - 3);
      // En mode défilant, les noms hors fenêtre ne doivent pas être réduits.
      const disponibleL = defilementActif ? Infinity : Math.max(1, zone.right - rect.left - 10);
      const echelle = Math.min(1, disponibleH / rect.height, disponibleL / rect.width);
      if (echelle < 1) nom.style.setProperty("--echelle-nom", echelle.toFixed(3));
    }
  }

  if (defilementActif && cadre.clientWidth > 0) {
    const dernier = ligne.children[ligne.children.length - 1];
    const pas = dernier.offsetWidth || cadre.clientWidth / LIMITE_STATIONS;
    const finCellules = dernier.getBoundingClientRect().right;
    let extremite = finCellules;
    for (const nom of noms) extremite = Math.max(extremite, nom.getBoundingClientRect().right);
    const marge = Math.max(pas * 1.15, extremite - finCellules + pas * .2);
    ligne.style.setProperty("--fin-defilant", Math.ceil(marge) + "px");
    cadre.scrollLeft = proportion * maximumPlan();
  } else {
    cadre.scrollLeft = 0;
  }

  actualiserProgressionPlan();
}

function actualiserProgressionPlan() {
  if (!defilementActif) return;
  const cadre = $("plan-fenetre");
  const total = cadre.scrollWidth || 1;
  const largeur = Math.min(100, cadre.clientWidth / total * 100);
  const position = Math.max(0, cadre.scrollLeft) / total * 100;
  $("progression-curseur").style.width = largeur + "%";
  $("progression-curseur").style.left = Math.min(100 - largeur, position) + "%";
}

// Avance de deux arrêts par étape : pause de lecture, pause au terminus,
// puis retour immédiat au début. Aucun minuteur actif en mode fixe.
function programmerPlan(delai = PAUSE_PLAN) {
  clearTimeout(minuteriePlan);
  if (!defilementActif) return;

  minuteriePlan = setTimeout(() => {
    if (!defilementActif) return;
    const cadre = $("plan-fenetre");
    const maximum = maximumPlan();
    if (maximum <= 2) {
      programmerPlan();
      return;
    }
    if (cadre.scrollLeft >= maximum - 2) {
      cadre.scrollTo({ left: 0, behavior: "auto" });
      programmerPlan(PAUSE_PLAN);
      return;
    }
    const pas = $("ligne").children[0]?.offsetWidth || cadre.clientWidth / LIMITE_STATIONS;
    const cible = Math.min(maximum, cadre.scrollLeft + 2 * pas);
    cadre.scrollTo({ left: cible, behavior: mouvementReduit.matches ? "auto" : "smooth" });
    programmerPlan(cible >= maximum - 2 ? PAUSE_TERMINUS : PAUSE_PLAN);
  }, delai);
}

$("plan-fenetre").addEventListener("scroll", actualiserProgressionPlan, { passive: true });
// L'utilisateur peut aussi faire glisser le plan si nécessaire. L'automatisme
// reprend après une pause ; en mode fixe, ces événements ne font rien.
for (const evenement of ["wheel", "touchstart", "keydown", "pointerdown"]) {
  $("plan-fenetre").addEventListener(evenement, () => {
    if (defilementActif) programmerPlan(PAUSE_TERMINUS);
  }, { passive: true });
}

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    ajusterPlan(true);
    if (defilementActif) programmerPlan(PAUSE_PLAN);
  }, 150);
});

// Calcul du temps avant le prochain train
function attente(date) {
  if (!date) return "—";

  const secondes = (date - new Date()) / 1000;

  if (secondes <= 0) return "à quai";

  return `${Math.ceil(secondes / 60)} min`;
}


// Mise à jour de l'heure et des passages
function actualiserHeure() {
  const maintenant = new Date();

  // On garde les trains qui ne sont pas passés
  const aVenir = passages.filter(
    (date) => date - maintenant > -20000
  );

  $("premier").textContent = attente(aVenir[0]);

  $("suivant").textContent = attente(aVenir[1]);
  actualiserTempsTrajet(maintenant.getTime());
  actualiserPositions();
}


// Premier chargement
actualiserHeure();
charger();

// Actualisation des données toutes les 30 secondes
setInterval(charger, 30000);

// Actualisation de l'heure chaque seconde
setInterval(actualiserHeure, 1000);

