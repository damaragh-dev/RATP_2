require("dotenv").config();

const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const PRIM_URL =
  "https://prim.iledefrance-mobilites.fr/marketplace/stop-monitoring";
  const DISRUPTIONS_URL =
  "https://prim.iledefrance-mobilites.fr/marketplace/disruptions_bulk/disruptions/v2";

const LINE_REF = "STIF:Line::C01372:";


app.use(express.static(path.join(__dirname, "public")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "ecran1.html"));
});


const stations = {
  dauphine: process.env.MONITORING_REF_DAUPHINE,
  nation: process.env.MONITORING_REF_NATION
};


function findVisits(data, results = []) {
  if (!data || typeof data !== "object") return results;

  if (Array.isArray(data)) {
    data.forEach(item => findVisits(item, results));
    return results;
  }

  if (data.MonitoredVehicleJourney?.MonitoredCall) {
    results.push(data);
  }

  Object.values(data).forEach(value => {
    if (value && typeof value === "object") {
      findVisits(value, results);
    }
  });

  return results;
}


function getMinutes(visit) {
  const call = visit.MonitoredVehicleJourney.MonitoredCall;

  const date = call.ExpectedDepartureTime ||
               call.ExpectedArrivalTime ||
               call.AimedDepartureTime ||
               call.AimedArrivalTime;

  if (!date) return null;

  const minutes = Math.ceil(
    (new Date(date).getTime() - Date.now()) / 60000
  );

  return minutes >= 0 ? minutes : null;
}


function getPassages(data) {
  return findVisits(data)
    .map(visit => ({ minutes: getMinutes(visit) }))
    .filter(item => item.minutes !== null)
    .sort((a, b) => a.minutes - b.minutes)
    .slice(0, 2);
}


app.get("/api/passages", async (req, res) => {
  try {
    const station = req.query.station;

    if (!stations[station]) {
      return res.status(400).json({
        error: "Identifiant de station manquant ou incorrect."
      });
    }

    if (!process.env.PRIM_API_KEY) {
      return res.status(500).json({
        error: "Clé API PRIM non configurée."
      });
    }

    const url = new URL(PRIM_URL);

url.searchParams.set("MonitoringRef", stations[station]);
url.searchParams.set("LineRef", LINE_REF);

const response = await fetch(url, {
  method: "GET",
  headers: {
    "apikey": process.env.PRIM_API_KEY,
    "Accept": "application/json"
  }
});

    if (!response.ok) {
      const details = await response.text();
      console.error("Erreur PRIM :", response.status, details);

      return res.status(response.status).json({
        error: `Erreur PRIM HTTP ${response.status}`
      });
    }

    const data = await response.json();

    res.json({
      station,
      passages: getPassages(data),
      traffic: {
        status: "Information non connectée",
        message: "Le flux d'information trafic sera connecté séparément."
      }
    });

  } catch (error) {
    console.error("Erreur serveur :", error);

    res.status(500).json({
      error: "Impossible de récupérer les données PRIM."
    });
  }
});

app.get("/api/trafic", async (req, res) => {
  try {
    const response = await fetch(DISRUPTIONS_URL, {
      method: "GET",
      headers: {
        "apikey": process.env.PRIM_API_KEY,
        "Accept": "application/json"
      }
    });

    if (!response.ok) {
      const details = await response.text();

      console.error(
        "Erreur trafic PRIM :",
        response.status,
        details
      );

      return res.status(response.status).json({
        error: `Erreur trafic PRIM HTTP ${response.status}`
      });
    }

    const data = await response.json();

    const perturbations = (data.disruptions || []).filter(item => {
      const texte = [
        item.title,
        item.shortMessage,
        item.message
      ].join(" ").toLowerCase();

      return texte.includes("metro ligne 2") ||
             texte.includes("metro 2");
    });

    if (perturbations.length === 0) {
      return res.json({
        status: "Trafic normal",
        message: "Aucune perturbation de la ligne 2 trouvée."
      });
    }

    res.json({
      status: "Perturbation en cours",
      message: perturbations
        .map(item => item.shortMessage || item.title)
        .join(" | ")
    });

  } catch (error) {
    console.error("Erreur trafic :", error);

    res.status(500).json({
      status: "Information indisponible",
      message: "Impossible de récupérer les informations trafic."
    });
  }
});

    

app.listen(PORT, () => {
  console.log(`Métro Ligne 2 disponible sur http://localhost:${PORT}`);
});