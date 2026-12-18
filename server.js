const express = require("express");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const app = express();
const PORT = process.env.PORT || 3000;
const CLE_API = process.env.PRIM_API_KEY;
const BASE = "https://prim.iledefrance-mobilites.fr/marketplace";
const NAVITIA = BASE + "/v2/navitia";
const OPEN_DATA = "https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets";
const ID_LIGNE = "C01372"; // Identifiant PRIM de la ligne 2 (configuration de l'écran).
const REF_LIGNE = "line:IDFM:" + ID_LIGNE;
const STATION_DEFAUT = "Belleville";
const DIRECTION_DEFAUT = "Nation";
const TTL_PLAN = 6 * 60 * 60 * 1000;
// Un appel externe au plus toutes les 90 s pour une URL donnée.
const TTL_TEMPS_REEL = 90 * 1000;
const TTL_ASCENSEURS = 15 * 60 * 1000;

if (!CLE_API) {
  console.error("Clé PRIM_API_KEY introuvable dans .env");
  process.exit(1);
}

const liste = x => x == null ? [] : Array.isArray(x) ? x : [x];
const valeur = x => Array.isArray(x) ? valeur(x[0]) :
  typeof x === "object" && x !== null ? valeur(x.value) :
  String(x ?? "");
const normaliser = x => valeur(x).normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/\([^)]*\)/g, "").replace(/[^a-z0-9]/g, "");
function memeNom(a, b) {
  const x = normaliser(a), y = normaliser(b);
  return !!x && x === y;
}
const encode = encodeURIComponent;
const urlHoraires = BASE + "/requete-ligne?LineRef=" + encode("STIF:Line::" + ID_LIGNE + ":");
const urlTrafic = NAVITIA + "/line_reports/lines/" + encode(REF_LIGNE) + "/line_reports?count=100&disable_geojson=true";

// Cache des réponses réussies et mutualisation des demandes simultanées.
// En cas d'échec, attendre brièvement avant de réessayer (quota PRIM).
const cache = new Map();
async function lireJson(url, ttl, headers) {
  const adresse = String(url);
  const entree = cache.get(adresse);
  if (entree && Date.now() < entree.expire) return entree.promesse;
  if (entree?.enCours) return entree.promesse;
  const nouvelle = { expire: Infinity, enCours: true };
  cache.set(adresse, nouvelle);
  nouvelle.promesse = (async () => {
    try {
      const rep = await fetch(adresse, {
        headers,
        signal: AbortSignal.timeout(12000)
      });
      if (!rep.ok) throw new Error(new URL(adresse).hostname + " HTTP " + rep.status);
      const json = await rep.json();
      if (json?.error) throw new Error("API : " + (json.error.id || "réponse en erreur"));
      nouvelle.expire = Date.now() + ttl;
      return json;
    } catch (e) {
      nouvelle.expire = Date.now() + (/HTTP 429/.test(e.message) ? 5 * 60000 : 15000);
      throw e;
    } finally {
      nouvelle.enCours = false;
    }
  })();
  return nouvelle.promesse;
}

// Le jeton PRIM reste exclusivement sur les requêtes vers PRIM.
function lirePrim(url, ttl = TTL_TEMPS_REEL) {
  return lireJson(url, ttl, { apikey: CLE_API, Accept: "application/json" });
}
function lireOpenData(url, ttl = TTL_PLAN) {
  return lireJson(url, ttl, { Accept: "application/json" });
}

async function pagesNavitia(chemin, cle, params = {}) {
  const resultat = [];
  let page = 0;
  while (page < 10) {
    const query = new URLSearchParams({ count: "100", disable_geojson: "true", ...params, start_page: String(page) });
    const data = await lirePrim(NAVITIA + chemin + "?" + query, TTL_PLAN);
    if (!Array.isArray(data[cle])) throw new Error("Format Navitia inattendu : " + cle);
    resultat.push(...data[cle]);
    const pg = data.pagination;
    if (!pg || !pg.items_per_page ||
        (page + 1) * pg.items_per_page >= pg.total_result ||
        data[cle].length === 0) return resultat;
    page++;
  }
  throw new Error("Pagination Navitia incomplète");
}

function couleur(x, defaut = "#e6eaf0") {
  const s = valeur(x).replace(/^#/, "");
  return /^[\da-f]{6}$/i.test(s) ? "#" + s : defaut;
}

function couleurLisible(fond) {
  const v = fond.slice(1).match(/../g).map(s => parseInt(s, 16) / 255)
    .map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
  return (.2126 * v[0] + .7152 * v[1] + .0722 * v[2]) > .179 ? "#111111" : "#ffffff";
}

// Identifiants Navitia et codes exposés par le référentiel PRIM.
// La correspondance avec SIRI se fait par identifiant OU nom normalisé.
function refs(obj) {
  return [obj?.id, ...liste(obj?.codes).map(c => c.value)].map(valeur).filter(Boolean);
}
function cleRef(s) {
  const ref = valeur(s);
  // Les références SIRI finissent parfois par ':' ; Navitia utilise d'autres préfixes.
  return ref.split(":").filter(Boolean).at(-1)?.toLowerCase() || "";
}
function identiteStation(point) {
  const zone = point.stop_area;
  return {
    id: zone?.id || point.id,
    idZone: zone?.id || null,
    nom: zone?.name || point.name,
    noms: [...new Set([zone?.name, point.name].filter(Boolean))],
    refs: [...new Set([...refs(zone), ...refs(point)])]
  };
}
function correspondStation(station, nom, ref) {
  const cle = cleRef(ref);
  return station.noms.some(n => memeNom(n, nom)) ||
    (!!cle && station.refs.some(r => r === valeur(ref) || cleRef(r) === cle));
}

// route_schedules fournit les arrêts dans l'ordre des courses d'une route.
// Aucun tableau de stations ni de correspondances n'est codé en dur.
async function chargerRoutes() {
  const tableaux = await pagesNavitia("/lines/" + encode(REF_LIGNE) + "/route_schedules",
    "route_schedules", { depth: "2", duration: "86400", items_per_schedule: "1", data_freshness: "base_schedule" });
  const routes = [];
  for (const tableau of tableaux) {
    const info = tableau.display_informations || {};
    const stations = [];
    for (const row of liste(tableau.table?.rows)) {
      if (!row.stop_point) continue;
      const s = identiteStation(row.stop_point);
      s.horaireTheorique = dateNavitia(row.date_times?.[0]?.date_time);
      if (!s.id || !s.nom) continue;
      const precedente = stations.at(-1);
      if (precedente && precedente.id === s.id) {
        precedente.refs = [...new Set([...precedente.refs, ...s.refs])];
        precedente.noms = [...new Set([...precedente.noms, ...s.noms])];
      } else stations.push(s);
    }
    if (stations.length < 2) continue;
    const fond = couleur(info.color, "#173b9f");
    routes.push({
      stations,
      ligne: { numero: info.code || "2", couleur: fond, couleurTexte: couleurLisible(fond) },
      direction: stations.at(-1).nom,
      directionApi: info.direction,
      ids: [...new Set([tableau.route?.id, ...liste(tableau.links).filter(x=>x.type==="route"||x.rel==="routes").map(x=>x.id||x.value), ...liste(info.links).filter(x=>x.type==="route"||x.rel==="routes").map(x=>x.id||x.value), ...liste(tableau.table?.headers?.[0]?.links).filter(x=>x.type==="route"||x.rel==="routes").map(x=>x.id||x.value)].filter(Boolean))]
    });
  }
  if (!routes.length) throw new Error("Aucun tracé dans route_schedules");
  return routes;
}

function choisirTrajet(routes, nom, direction) {
  const possibilites = routes.map(route => ({
    route, index: route.stations.findIndex(s => s.id === nom || s.noms.some(n => memeNom(n, nom)))
  })).filter(x => x.index !== -1 &&
    (memeNom(x.route.direction, direction) || memeNom(x.route.directionApi, direction)));
  // En cas de variantes, préférer le tracé le plus complet jusqu'au terminus.
  return possibilites.sort((a, b) => b.route.stations.length - a.route.stations.length)[0];
}

function modeLigne(ligne) {
  const commercial = normaliser(ligne.commercial_mode?.name);
  const modes = liste(ligne.physical_modes).map(m => normaliser(m.name || m.id));
  const est = regex => regex.test(commercial) || modes.some(m => regex.test(m));
  if (est(/metro|subway/)) return "metro";
  if (est(/rer|rapidtransit/)) return "rer";
  if (est(/tram/)) return "tram";
  if (est(/funiculaire|funicular/)) return "funiculaire";
  if (est(/train|transilien|rail/)) return "train";
  if (est(/bus|autocar|coach|noctilien|trolley/)) return "bus";
  return undefined;
}

async function chargerCorrespondances(s, inclureBus = false) {
  if (!s.idZone) return { correspondances: [], correspondancesDisponibles: false };
  try {
    const lignes = await pagesNavitia("/stop_areas/" + encode(s.idZone) + "/lines", "lines", { depth: "1" });
    const uniques = new Map();
    for (const l of lignes) {
      if (l.id === REF_LIGNE || cleRef(l.id) === ID_LIGNE.toLowerCase()) continue;
      const mode = modeLigne(l);
      const numero = valeur(l.code);
      if (!mode || !numero || (mode === "bus" && !inclureBus)) continue;
      const fond = couleur(l.color);
      uniques.set(mode + ":" + numero, { id: l.id, mode, numero, couleur: fond, couleurTexte: couleurLisible(fond) });
    }
    const ordre = ["metro", "rer", "tram", "train", "funiculaire", "bus"];
    return { correspondances: [...uniques.values()].sort((a, b) =>
      ordre.indexOf(a.mode) - ordre.indexOf(b.mode) ||
      a.numero.localeCompare(b.numero, "fr", { numeric: true })), correspondancesDisponibles: true };
  } catch (e) {
    console.error("Correspondances :", s.nom, e.message);
    return { correspondances: [], correspondancesDisponibles: false };
  }
}

// Sorties : référentiel officiel IDFM. Les stop_area Navitia correspondent
// aux zones de correspondance (ZdC). On relie ZdC -> ZdA -> AccId -> Accès.
// Les sorties de tout le pôle sont affichées, sans inventer un sens de marche.
async function enregistrements(dataset, where, select, ttl = TTL_PLAN) {
  const resultats = [];
  const limite = 100;
  for (let offset = 0; offset < 10000; offset += limite) {
    const params = new URLSearchParams({ where, select, limit: String(limite), offset: String(offset) });
    const data = await lireOpenData(OPEN_DATA + "/" + dataset + "/records?" + params, ttl);
    if (!Array.isArray(data.results)) throw new Error("Format Open Data inattendu : " + dataset);
    resultats.push(...data.results);
    if (data.results.length < limite || resultats.length >= data.total_count) return resultats;
  }
  throw new Error("Pagination Open Data incomplète");
}

const identifiants = valeurs => [...new Set(valeurs.map(v => String(v ?? "")).filter(v => /^\d+$/.test(v)))];
async function enregistrementsParIds(dataset, champ, ids, select) {
  const resultats = [];
  for (let i = 0; i < ids.length; i += 50) {
    const condition = champ + " IN (" + ids.slice(i, i + 50).map(id => '"' + id + '"').join(",") + ")";
    resultats.push(...await enregistrements(dataset, condition, select));
  }
  return resultats;
}

async function chargerSorties(s) {
  const zdc = cleRef(s.idZone);
  if (!/^\d+$/.test(zdc)) return { sorties: [], sortiesDisponibles: false };
  try {
    const zones = await enregistrements("zones-d-arrets", 'zdcid = "' + zdc + '"', "zdaid,zdcid");
    const zdaIds = identifiants(zones.map(z => z.zdaid));
    if (!zdaIds.length) throw new Error("Zone de correspondance absente du référentiel");
    const liens = await enregistrementsParIds("relations-acces", "zdaid", zdaIds, "zdaid,accid");
    const accessIds = identifiants(liens.map(l => l.accid));
    if (!accessIds.length) return { sorties: [], sortiesDisponibles: true };
    const acces = await enregistrementsParIds("acces", "accid", accessIds, "accid,accname,accshortname,accisexit,accdescription");
    if (new Set(acces.map(a => String(a.accid))).size < accessIds.length) {
      throw new Error("Référentiel des accès incomplet");
    }
    const sorties = new Map();
    for (const a of acces) {
      if (!["true", "1", "oui"].includes(String(a.accisexit).toLowerCase().trim())) continue;
      const nom = String(a.accname ?? "").trim();
      const numero = String(a.accshortname ?? "").trim();
      if (!nom && !numero) continue;
      sorties.set(String(a.accid), { id: String(a.accid), numero, nom, description:String(a.accdescription||"").trim() });
    }
    return { sorties: [...sorties.values()].sort((a,b) =>
      (a.numero || "zzz").localeCompare(b.numero || "zzz", "fr", { numeric: true }) ||
      a.nom.localeCompare(b.nom, "fr")), sortiesDisponibles: true };
  } catch (e) {
    console.error("Sorties :", s.nom, e.message);
    return { sorties: [], sortiesDisponibles: false };
  }
}

// Ascenseurs du pôle multimodal : uniquement le statut officiel, jamais
// une garantie d'accessibilité totale de la ligne ou du chemin jusqu'au quai.
async function chargerAscenseurs(s) {
  const zdc = cleRef(s.idZone);
  if (!/^\d+$/.test(zdc)) return { ascenseurs: [], ascenseursDisponibles: false };
  try {
    const data = await enregistrements("etat-des-ascenseurs", 'zdcid = "' + zdc + '"',
      "zdcid,liftid,liftstatus,liftsituation,liftdirection,liftstateupdate,liftreason", TTL_ASCENSEURS);
    const uniques = new Map();
    const raisons = { liftFailure: "Problème technique", closedForMaintenance: "Maintenance", undefinedEquipmentProblem: "Autre problème technique" };
    for (const a of data) {
      if (!a.liftid) continue;
      const etatBrut = String(a.liftstatus || "").toLowerCase().trim();
      const etat = etatBrut === "available" ? "disponible" :
        ["notavailable", "unavailable"].includes(etatBrut) ? "hors-service" : "inconnu";
      const fiche = { id: String(a.liftid), etat, situation: String(a.liftsituation || ""),
        direction: String(a.liftdirection || ""), maj: String(a.liftstateupdate || ""),
        raison: raisons[a.liftreason] || "" };
      const precedente = uniques.get(fiche.id);
      if (!precedente || fiche.maj >= precedente.maj) uniques.set(fiche.id, fiche);
    }
    const ordre = {"hors-service":0, inconnu:1, disponible:2};
    return { ascenseurs: [...uniques.values()].sort((a,b) => ordre[a.etat]-ordre[b.etat]), ascenseursDisponibles: true };
  } catch (e) {
    console.error("Ascenseurs :", s.nom, e.message);
    return { ascenseurs: [], ascenseursDisponibles: false };
  }
}

// Le référentiel Accès n'a pas d'indicateur PMR par sortie. Rapprocher
// uniquement les ascenseurs qui nomment explicitement une sortie unique.
// L'état d'un équipement ne certifie JAMAIS l'accessibilité du chemin entier.
function associerAscenseursSorties(sorties,ascenseurs) {
  const correspondances=new Map();
  const mots=t=>String(t||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  for(const a of ascenseurs) {
    const lieu=mots(a.situation);
    if(!lieu)continue;
    const matches=sorties.filter(s=>{
      const numero=mots(s.numero), nom=mots(s.nom);
      const n=numero && sorties.filter(x=>mots(x.numero)===numero).length===1
        && (" "+lieu+" ").includes(" sortie "+numero+" ");
      // Nom complet après "sortie" ou "accès", uniquement si non ambigu.
      const m=nom.length>=5 && sorties.filter(x=>mots(x.nom)===nom).length===1
        && ((" "+lieu+" ").includes(" sortie "+nom+" ")||(" "+lieu+" ").includes(" acces "+nom+" "));
      return n||m;
    });
    if(matches.length!==1)continue;
    const id=matches[0].id;
    if(!correspondances.has(id))correspondances.set(id,[]);
    correspondances.get(id).push(a);
  }
  return sorties.map(s=>({...s,ascenseurs:correspondances.get(s.id)||[]}));
}

// Conversion des horaires civils Navitia en instants Europe/Paris.
// Une date ambiguë (changement d'heure) n'est pas utilisée comme prévision.
const horlogeParis=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Paris",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
function civilParis(ms) {
  const p=Object.fromEntries(horlogeParis.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
  return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);
}
function departNavitia(v) {
  const texte=valeur(v);
  if(!/^\d{8}T\d{6}$/.test(texte))return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(texte)?Date.parse(texte):NaN;
  const civil=dateNavitia(texte);
  if(!Number.isFinite(civil)) return NaN;
  const ms=civil-(civilParis(civil)-civil);
  const compatibles=[ms-3600000,ms,ms+3600000].filter(x=>civilParis(x)===civil);
  return compatibles.length===1?compatibles[0]:NaN;
}

// Prochains départs par destination. SIRI en premier, un seul tableau
// Navitia théorique de secours pour les lignes sans données SIRI.
async function chargerDepartsCorrespondances(s, correspondances) {
  const zdc = cleRef(s.idZone);
  if (!/^\d+$/.test(zdc)) return { departsCorrespondances: [], departsDisponibles: false };
  if (!correspondances.length) return { departsCorrespondances: [], departsDisponibles: true };
  const lignes = new Map(correspondances.map(l => [cleRef(l.id), l]));
  const groupes = new Map(), observes=new Set();
  let siriOK=false,navitiaOK=false;
  const maintenant=Date.now();
  function ajouter(ligne,destination,depart,source) {
    if(!destination||!Number.isFinite(depart)||depart<maintenant-20000||depart>maintenant+3*3600000)return;
    const cle=ligne.id+":"+normaliser(destination);
    if(!groupes.has(cle))groupes.set(cle,{...ligne,destination,source,dates:[]});
    const groupe=groupes.get(cle);
    // Ne jamais mélanger un départ estimé et un départ théorique.
    if(groupe.source!==source)return;
    groupe.dates.push(depart);
  }
  try {
    const url = BASE + "/requete-unitaire?MonitoringRef=" + encode("STIF:StopArea:SP:" + zdc + ":");
    const data = await lirePrim(url);
    const livraison = data?.Siri?.ServiceDelivery?.StopMonitoringDelivery;
    if (!livraison || liste(livraison).some(d => d.Status === false || d.Status === "false")) throw new Error("SIRI StopMonitoring indisponible");
    siriOK=true;
    for (const v of liste(livraison).flatMap(d => liste(d.MonitoredStopVisit))) {
      const course = v.MonitoredVehicleJourney || {};
      const ligne = lignes.get(cleRef(course.LineRef));
      const appel = course.MonitoredCall || {};
      if(!ligne)continue;
      observes.add(ligne.id);
      if(annule(course.Cancellation) || !appelValide(appel))continue;
      const destination = valeur(course.DestinationName) || valeur(course.DirectionName);
      const depart=dateSiri(appel.ExpectedDepartureTime||appel.ExpectedArrivalTime);
      ajouter(ligne,destination,depart,"temps-reel");
    }
  } catch (e) { console.error("Départs des correspondances :", s.nom, e.message); }
  if(correspondances.some(l=>!observes.has(l.id)))try {
    const query=new URLSearchParams({count:"100",depth:"2",data_freshness:"base_schedule",disable_geojson:"true",duration:"10800"});
    const json=await lirePrim(NAVITIA+"/stop_areas/"+encode(s.idZone)+"/stop_schedules?"+query);
    if(!Array.isArray(json.stop_schedules))throw new Error("Format des horaires théoriques inattendu");
    navitiaOK=true;
    for(const horaire of json.stop_schedules) {
      const ligne=lignes.get(cleRef(horaire.route?.line?.id));
      if(!ligne||observes.has(ligne.id))continue;
      const destination=valeur(horaire.display_informations?.direction)||valeur(horaire.route?.direction?.name);
      for(const dt of liste(horaire.date_times)) {
        if(liste(dt.additional_informations).some(v=>/cancel|deleted|notserv/i.test(valeur(v))))continue;
        ajouter(ligne,destination,departNavitia(dt.date_time),"theorique");
      }
    }
  } catch(e) { console.error("Horaires théoriques des correspondances :",s.nom,e.message); }
  const departsCorrespondances=[...groupes.values()].map(g=>{
    const dates=[...new Set(g.dates)].sort((a,b)=>a-b).slice(0,5).map(d=>new Date(d).toISOString());
    return {...g,dates,date:dates[0]};
  }).sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
  return {departsCorrespondances,departsDisponibles:siriOK||navitiaOK};
}

async function enrichirStations(stations) {
  const resultat = [];
  // Limite à cinq requêtes de correspondance simultanées.
  for (let i = 0; i < stations.length; i += 5) {
    resultat.push(...await Promise.all(stations.slice(i, i + 5).map(async s => ({
      nom: s.nom, id: s.id, ...await chargerCorrespondances(s)
    }))));
  }
  return resultat;
}

function extraireCourses(json) {
  const livraison = json?.Siri?.ServiceDelivery?.EstimatedTimetableDelivery;
  if (!livraison) throw new Error("Format SIRI inattendu");
  if (liste(livraison).some(d => d.Status === false || d.Status === "false")) {
    throw new Error("PRIM signale un service SIRI indisponible");
  }
  return liste(livraison).flatMap(d => liste(d.EstimatedJourneyVersionFrame)
    .flatMap(f => liste(f.EstimatedVehicleJourney)));
}
function appels(course) {
  return liste(course.EstimatedCalls?.EstimatedCall ?? course.EstimatedCalls);
}
const annule = x => x === true || x === "true";

function dateSiri(v) {
  return Date.parse(valeur(v));
}
function dateNavitia(v) {
  // Les dates compactes du tableau horaire sont locales. Pour calculer
  // une durée dans une même colonne, on soustrait les dates civiles.
  const t = valeur(v);
  const m = t.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/);
  if (m) {
    const [,y,mo,d,h,mi,se] = m.map(Number);
    if (y < 2000 || mo<1 || mo>12 || d<1 || d>31 || h>23 || mi>59 || se>59) return null;
    return Date.UTC(y,mo-1,d,h,mi,se);
  }
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
}
function appelValide(a) {
  return !!a && !annule(a.Cancellation) &&
    !/cancel|notserv|no.?service|deleted/i.test(valeur(a.DepartureStatus) + " " + valeur(a.ArrivalStatus));
}
function indexAppel(stations,a) {
  return stations.findIndex(s=>correspondStation(s,a.StopPointName,a.StopPointRef));
}
function courseVersTerminus(course, stations, arrets) {
  const terminus = stations.at(-1);
  const nom = valeur(course.DestinationName);
  const ref = valeur(course.DestinationRef);
  if (nom) return correspondStation(terminus, nom, ref);
  if (ref && correspondStation(terminus, "", ref)) return true;
  if (ref && stations.some(s=>correspondStation(s,"",ref))) return false;
  // Sans destination, seul un ordre croissant finissant au terminus confirme le sens.
  const indices = arrets.map(a=>indexAppel(stations,a)).filter(i=>i>=0);
  return indices.length>=2 && indices.at(-1)===stations.length-1 &&
    indices.every((v,i)=>i===0||v>=indices[i-1]);
}
function dureesTheoriques(trajet) {
  const {route,index} = trajet;
  const debut = route.stations[index].horaireTheorique;
  if (!Number.isFinite(debut)) return [];
  let dernier = debut;
  return route.stations.slice(index+1).flatMap(s => {
    const date = s.horaireTheorique;
    const delta = Number.isFinite(date) ? date-debut : -1;
    if(delta<=0 || delta>=3*3600000 || date<=dernier) return [];
    dernier=date;
    return [{id:s.id,minutes:Math.ceil(delta/60000),secondes:Math.ceil(delta/1000)}];
  });
}

// Durée de chaque destination sur UNE course, jamais entre deux trains.
// En cas de prévisions partielles ou incohérentes, préférer un trajet
// théorique complet et identifié plutôt qu'un assemblage trompeur.
function calculerTrajetCourse(course,trajet,theoriques) {
  const {route,index}=trajet, stations=route.stations;
  const ignores=new Set(), estimees=new Map();
  let dernierIndex=index, derniereDate=course.depart, incoherent=false;
  for(const a of course.arrets) {
    const i=indexAppel(stations,a);
    if(i<=index)continue;
    if(!appelValide(a)){ignores.add(stations[i].id);continue;}
    const date=dateSiri(a.ExpectedArrivalTime || a.ExpectedDepartureTime);
    if(!Number.isFinite(date))continue;
    if(i<=dernierIndex||date<=derniereDate||date-course.depart>=3*3600000){
      incoherent=true;continue;
    }
    const secondes=Math.ceil((date-course.depart)/1000);
    estimees.set(stations[i].id,{id:stations[i].id,secondes,minutes:Math.ceil(secondes/60)});
    dernierIndex=i;derniereDate=date;
  }
  const attendus=stations.slice(index+1).filter(s=>!ignores.has(s.id));
  const bonnesTheoriques=theoriques.filter(d=>!ignores.has(d.id));
  const complet=attendus.every(s=>estimees.has(s.id));
  const completTheorique=attendus.every(s=>bonnesTheoriques.some(d=>d.id===s.id));
  let durees=[],sourceDurees=null;
  if(!incoherent&&complet&&estimees.size) {
    durees=[...estimees.values()].filter(d=>!ignores.has(d.id));sourceDurees="estimee";
  } else if(bonnesTheoriques.length&&(completTheorique||incoherent||!estimees.size)) {
    durees=bonnesTheoriques;sourceDurees="theorique";
  } else if(!incoherent&&estimees.size) {
    durees=[...estimees.values()].filter(d=>!ignores.has(d.id));sourceDurees="estimee";
  }
  return {depart:new Date(course.depart).toISOString(),durees,sourceDurees,nonDesservis:[...ignores]};
}
function extraireService(json, trajet, maintenant=Date.now()) {
  const {route,index} = trajet;
  const stations=route.stations, candidats=[], positions=[];
  if(index===stations.length-1) return {prochains:[],durees:[],sourceDurees:null,positions:[],trajets:[],dureesTheoriques:[]};
  for(const course of extraireCourses(json)) {
    if(annule(course.Cancellation)) continue;
    const arrets=appels(course);
    if(!courseVersTerminus(course,stations,arrets)) continue;
    for(let i=0;i<arrets.length;i++){
      const a=arrets[i];
      if(indexAppel(stations,a)!==index || !appelValide(a)) continue;
      const depart=dateSiri(a.ExpectedDepartureTime || a.ExpectedArrivalTime);
      if(Number.isFinite(depart) && depart>=maintenant-20000) candidats.push({depart,arrets:arrets.slice(i+1)});
      break;
    }
    // Position facultative : dernier départ ACTUEL enregistré + prochaine
    // arrivée ESTIMÉE sur une section adjacente. Pas de GPS ni de position
    // déduite d'un horaire théorique ou d'un départ seulement prévu.
    const enregistres=liste(course.RecordedCalls?.RecordedCall ?? course.RecordedCalls)
      .filter(appelValide).map(a=>({i:indexAppel(stations,a),date:dateSiri(a.ActualDepartureTime)}))
      .filter(a=>a.i>=0 && Number.isFinite(a.date) && a.date<=maintenant)
      .sort((a,b)=>b.date-a.date);
    const dernier=enregistres[0];
    if(!dernier || dernier.i<index-1 || maintenant-dernier.date>5*60000) continue;
    const suivant=arrets.find(a=>indexAppel(stations,a)===dernier.i+1 && appelValide(a));
    const arrivee=dateSiri(suivant?.ExpectedArrivalTime);
    if(!Number.isFinite(arrivee)||arrivee<=maintenant||arrivee-dernier.date>5*60000) continue;
    const de=stations[dernier.i], vers=stations[dernier.i+1];
    if(!de||!vers) continue;
    positions.push({de:de.id,vers:vers.id,deNom:de.nom,versNom:vers.nom,
      depart:new Date(dernier.date).toISOString(),arrivee:new Date(arrivee).toISOString()});
  }
  candidats.sort((a,b)=>a.depart-b.depart);
  const theoriques=dureesTheoriques(trajet);
  const uniques=[...new Map(candidats.slice().reverse().map(c=>[c.depart,c])).values()].sort((a,b)=>a.depart-b.depart).slice(0,10);
  const trajets=uniques.map(c=>calculerTrajetCourse(c,trajet,theoriques));
  const prochains=trajets.map(c=>c.depart);
  const premier=trajets[0];
  return {prochains, trajets, dureesTheoriques:theoriques,
    durees:premier?premier.durees:theoriques,
    sourceDurees:premier?premier.sourceDurees:theoriques.length?"theorique":null,
    positions:[...new Map(positions.map(p=>[p.de+":"+p.vers+":"+p.depart,p])).values()]};
}

// Une alerte d'équipement n'est PAS une perturbation de la circulation.
function estEquipement(d) {
  const etiquettes=[...liste(d.tags).map(t=>t?.name||t),d.cause,d.category].map(normaliser).join(" ");
  return /ascenseur|escalier|accessibilite|equipement|elevator|lift|escalator/.test(etiquettes);
}
function estPerturbationCirculation(d) {
  if(estEquipement(d))return false;
  const effet=String(d.severity?.effect||"").toUpperCase();
  return ["NO_SERVICE","SIGNIFICANT_DELAYS","REDUCED_SERVICE","MODIFIED_SERVICE","DETOUR","STOP_MOVED"].includes(effet);
}
// Impacts géographiques structurés : jamais transformer un message libre
// ou une course isolée annulée en fermeture d'une station.
function extraireImpacts(json,trajet) {
  const {route,index}=trajet, stations=route.stations;
  const etatsStations=new Map(),segments=new Map();
  const priorite={ralenti:1,interrompu:2,"non-desservie":3};
  function ecrire(map,i,etat) {
    if(i<index||i<0) return;
    if(!map.has(i)||priorite[etat]>priorite[map.get(i)]) map.set(i,etat);
  }
  const trouver = objet => {
    const p=objet?.stop_area||objet?.stop_point||objet;
    return p?stations.findIndex(s=>correspondStation(s,p.name,p.id)):-1;
  };
  function section(sec,etat) {
    if(!sec)return;
    const ids=liste(sec.routes).map(r=>typeof r==="string"?r:r.id).filter(Boolean);
    const de=trouver(sec.from),vers=trouver(sec.to);
    if(de<0||vers<0)return;
    // Si les routes sont précisées, vérifier leur identifiant ou, faute d'ID
    // Navitia, l'ordre de la section (ne jamais inverser un impact directionnel).
    if(ids.length && (route.ids.length ? !ids.some(id=>route.ids.includes(id)) : de>vers))return;
    if(de===vers){ecrire(etatsStations,de,etat==="interrompu"?"non-desservie":etat);return;}
    for(let i=Math.min(de,vers);i<Math.max(de,vers);i++)ecrire(segments,i,etat);
  }
  for(const d of liste(json.disruptions)) {
    if(d.status && d.status!=="active")continue;
    // Un ascenseur hors service peut être classé SIGNIFICANT_DELAYS par PRIM.
    // Ne jamais traduire une panne d'équipement en ralentissement de métro.
    if(estEquipement(d))continue;
    const effet=String(d.severity?.effect||"").toUpperCase();
    const etat=effet==="NO_SERVICE"?"interrompu":
      ["SIGNIFICANT_DELAYS","REDUCED_SERVICE","MODIFIED_SERVICE","DETOUR"].includes(effet)?"ralenti":null;
    if(!etat)continue;
    for(const impact of liste(d.impacted_objects)){
      const pt=impact.pt_object||{};
      if(impact.impacted_section||impact.impacted_rail_section){
        section(impact.impacted_section||impact.impacted_rail_section,etat);
        continue;
      }
      if(pt.embedded_type==="stop_area" || pt.embedded_type==="stop_point") {
        // Un quai n'est pas nécessairement toute la station : ne pas barrer
        // toute une station si seule une plateforme est concernée.
        if(pt.embedded_type==="stop_area")ecrire(etatsStations,trouver(pt),etat==="interrompu"?"non-desservie":etat);
        else if(etat==="ralenti") ecrire(etatsStations,trouver(pt),etat);
      } else if(pt.embedded_type==="line" && cleRef(pt.id||pt.line?.id)===ID_LIGNE.toLowerCase() && !liste(impact.impacted_stops).length) {
        for(let i=index;i<stations.length-1;i++)ecrire(segments,i,etat);
      }
    }
  }
  return {
    stations:[...etatsStations].map(([i,etat])=>({id:stations[i].id,etat})),
    segments:[...segments].filter(([i])=>i<stations.length-1).map(([i,etat])=>({de:stations[i].id,vers:stations[i+1].id,etat}))
  };
}

function extraireTrafic(json) {
  if (!Array.isArray(json.disruptions)) throw new Error("Format info trafic inattendu");
  const messages = json.disruptions.filter(d => !d.status || d.status === "active").map(d => {
    const m = liste(d.messages);
    const texte = m.find(x => x.channel?.types?.includes("web"))?.text ||
      m.find(x => x.text)?.text || d.cause || "Perturbation signalée";
    // line_reports est demandé pour la ligne 2 ; le type distingue
    // les perturbations de circulation et les informations d'accessibilité.
    return {message:String(texte).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
      type:estEquipement(d)?"equipement":estPerturbationCirculation(d)?"circulation":"information"};
  });
  const priorite={circulation:0,equipement:1,information:2};
  return [...new Map(messages.filter(m=>m.message).map(m=>[m.type+":"+m.message,m])).values()]
    .sort((a,b)=>priorite[a.type]-priorite[b.type]);
}

// Liste explicite : aucun accès public au .env ni à server.js.
app.get(["/", "/index.html", "/ecran3"], (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get(["/ecran4", "/ecran4.html"], (req, res) => res.sendFile(path.join(__dirname, "ecran4.html")));
for (const fichier of ["style.css", "station.css", "theme-mixte.css", "script.js", "station.js", "commun.js", "navigation.js"]) {
  app.get("/" + fichier, (req, res) => res.sendFile(path.join(__dirname, fichier)));
}
app.get("/api/test", (req, res) => res.json({ serveur: "OK", cleAPI: "Présente" }));
app.get("/api/ligne", async (req, res) => {
  const nom = typeof req.query.station === "string" ? req.query.station : STATION_DEFAUT;
  const direction = typeof req.query.direction === "string" ? req.query.direction : DIRECTION_DEFAUT;
  res.set("Cache-Control", "no-store");
  let routes;
  try {
    routes = await chargerRoutes();
  } catch (e) {
    console.error("Tracé Navitia :", e.message);
    return res.status(503).json({ erreur: "Plan PRIM momentanément indisponible. Vérifier /api/test-prim." });
  }
  const trajet = choisirTrajet(routes, nom, direction);
  if (!trajet) return res.status(400).json({
    erreur: "Station ou direction inconnue pour cette ligne",
    directionsDisponibles: [...new Set(routes.map(r => r.direction))]
  });
  const fin = trajet.route.stations.slice(trajet.index);
  const secours=dureesTheoriques(trajet);
  const videHoraires = {prochains:[],durees:secours,sourceDurees:"theorique",positions:[],trajets:[],dureesTheoriques:secours};
  const videImpacts = {stations:[],segments:[]};
  const [horaires, trafic, stations] = await Promise.all([
    (fin.length === 1 ? Promise.resolve({...videHoraires,durees:[],sourceDurees:null}) : lirePrim(urlHoraires).then(j => extraireService(j, trajet)))
      .then(value => ({ ok: true, value }), e => { console.error("Horaires :", e.message); return { ok: false, value: videHoraires }; }),
    lirePrim(urlTrafic).then(j=>({messages:extraireTrafic(j),impacts:extraireImpacts(j,trajet)}))
      .then(value => ({ ok: true, value }), e => { console.error("Trafic :", e.message); return { ok: false, value: {messages:[{ message: "Information trafic momentanément indisponible" }],impacts:videImpacts} }; }),
    enrichirStations(fin)
  ]);
  const messages = [...trafic.value.messages];
  if (!horaires.ok) messages.push({ message: "Horaires temps réel indisponibles" });
  else if (fin.length === 1) messages.push({ message: "Terminus de cette direction" });
  else if (!horaires.value.prochains.length) messages.push({ message: "Aucun prochain passage en temps réel disponible" });
  if (stations.some(s => !s.correspondancesDisponibles)) messages.push({ message: "Certaines correspondances sont momentanément indisponibles" });
  res.json({
    ligne: trajet.route.ligne,
    direction: trajet.route.direction,
    prochains: horaires.value.prochains,
    durees: horaires.value.durees,
    trajets: horaires.value.trajets,
    dureesTheoriques: horaires.value.dureesTheoriques,
    sourceDurees: horaires.value.durees.length ? horaires.value.sourceDurees : null,
    positions: horaires.value.positions,
    impacts: trafic.value.impacts,
    stations,
    arretsRestants: stations.length - 1,
    perturbations: messages,
    horairesDisponibles: horaires.ok,
    traficDisponible: trafic.ok
  });
});

// Les deux écrans partagent le même sélecteur. Aucun nom de station codé en dur.
app.get("/api/stations", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const routes = await chargerRoutes();
    const catalogue = new Map();
    for (const r of routes) {
      const actuelle = catalogue.get(r.direction);
      if (!actuelle || actuelle.stations.length < r.stations.length) catalogue.set(r.direction, r);
    }
    res.json({
      ligne: routes[0].ligne,
      directions: [...catalogue.values()].map(r => ({
        nom: r.direction,
        stations: r.stations.map(s => ({ id: s.id, nom: s.nom }))
      }))
    });
  } catch (e) {
    console.error("Catalogue stations :", e.message);
    res.status(503).json({ erreur: "Liste des stations momentanément indisponible" });
  }
});

// Écran 4 : station courante seulement, avec les correspondances et les sorties.
app.get("/api/station", async (req, res) => {
  const nom = typeof req.query.station === "string" ? req.query.station : STATION_DEFAUT;
  const direction = typeof req.query.direction === "string" ? req.query.direction : DIRECTION_DEFAUT;
  res.set("Cache-Control", "no-store");
  try {
    const routes = await chargerRoutes();
    const trajet = choisirTrajet(routes, nom, direction);
    if (!trajet) return res.status(400).json({ erreur: "Station ou direction inconnue pour cette ligne" });
    const s = trajet.route.stations[trajet.index];
    const [correspondances, sorties, ascenseurs, trafic] = await Promise.all([
      chargerCorrespondances(s, true),
      chargerSorties(s),
      chargerAscenseurs(s),
      lirePrim(urlTrafic).then(extraireTrafic)
        .then(value => ({ ok: true, value }), e => {
          console.error("Trafic :", e.message);
          return { ok: false, value: [{ message: "Information trafic momentanément indisponible" }] };
        })
    ]);
    const departs = correspondances.correspondancesDisponibles
      ? await chargerDepartsCorrespondances(s, correspondances.correspondances)
      : {departsCorrespondances:[],departsDisponibles:false};
    res.json({
      ligne: trajet.route.ligne,
      direction: trajet.route.direction,
      station: { id: s.id, nom: s.nom },
      ...correspondances, ...sorties, ...ascenseurs, ...departs,
      sorties:associerAscenseursSorties(sorties.sorties,ascenseurs.ascenseurs),
      perturbations: trafic.value,
      traficDisponible: trafic.ok
    });
  } catch (e) {
    console.error("Station :", e.message);
    res.status(503).json({ erreur: "Informations de la station momentanément indisponibles" });
  }
});

// Diagnostics : vérifier séparément les droits et formats des trois sources.
app.get("/api/test-prim", async (req, res) => {
  const nom = typeof req.query.station === "string" ? req.query.station : STATION_DEFAUT;
  const direction = typeof req.query.direction === "string" ? req.query.direction : DIRECTION_DEFAUT;
  const trouve = chargerRoutes().then(routes=>{
    const trajet=choisirTrajet(routes,nom,direction);
    if(!trajet)throw Error("Station ou direction inconnue");
    return {routes,s:trajet.route.stations[trajet.index],trajet};
  });
  const resultats = await Promise.allSettled([
    trouve.then(async ({routes,s})=>({
      directions:routes.map(r=>({terminus:r.direction,stations:r.stations.map(s=>s.nom)})),
      exempleCorrespondances:await chargerCorrespondances(s)
    })),
    lirePrim(urlHoraires).then(json=>{
      const courses=extraireCourses(json);
      const coursesAvecDepartReel=courses.filter(c=>liste(c.RecordedCalls?.RecordedCall??c.RecordedCalls)
        .some(a=>Number.isFinite(dateSiri(a.ActualDepartureTime)))).length;
      return {courses:courses.length,coursesAvecDepartReel};
    }),
    lirePrim(urlTrafic).then(json=>({perturbations:extraireTrafic(json)})),
    trouve.then(async ({s})=>{
      const data=await chargerSorties(s);
      if(!data.sortiesDisponibles)throw Error("Référentiel des sorties indisponible");
      return {station:s.nom,sorties:data.sorties.length};
    }),
    trouve.then(async ({s})=>{
      const data=await chargerAscenseurs(s);
      if(!data.ascenseursDisponibles)throw Error("Référentiel des ascenseurs indisponible");
      return {station:s.nom,ascenseurs:data.ascenseurs.length};
    }),
    trouve.then(async ({s})=>{
      const c=await chargerCorrespondances(s,true);
      if(!c.correspondancesDisponibles)throw Error("Correspondances indisponibles");
      const data=await chargerDepartsCorrespondances(s,c.correspondances);
      if(!data.departsDisponibles)throw Error("Prochains départs des correspondances indisponibles");
      return {station:s.nom,departs:data.departsCorrespondances.length};
    })
  ]);
  const retour=x=>x.status==="fulfilled"?{ok:true,...x.value}:{ok:false,erreur:x.reason.message};
  res.json({navitia:retour(resultats[0]),horaires:retour(resultats[1]),trafic:retour(resultats[2]),
    sorties:retour(resultats[3]),ascenseurs:retour(resultats[4]),departsCorrespondances:retour(resultats[5])});
});

app.listen(PORT, "127.0.0.1", () => console.log("Serveur démarré : http://localhost:" + PORT));
