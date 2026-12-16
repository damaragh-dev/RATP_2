// api/passages.js : appelle PRIM côté serveur, la clé ne sort jamais d'ici
module.exports = async (req, res) => {
  // 1. Le front envoie l'arrêt dans l'URL : /api/passages?stop=STIF:StopPoint:Q:XXXXX:
  const stop = req.query.stop;
  if (!stop) {
    return res.status(400).json({ error: "Paramètre 'stop' manquant" });
  }

  try {
    // 2. Appel à PRIM avec la clé lue dans les variables d'environnement
    const url =
      "https://prim.iledefrance-mobilites.fr/marketplace/stop-monitoring?MonitoringRef=" +
      encodeURIComponent(stop);
    const response = await fetch(url, {
      headers: { apikey: process.env.PRIM_API_KEY },
    });

    if (!response.ok) {
      return res.status(502).json({ error: "PRIM a répondu " + response.status });
    }

    // 3. On simplifie la réponse pour tes devs front
    const data = await response.json();
    const visits =
      data?.Siri?.ServiceDelivery?.StopMonitoringDelivery?.[0]?.MonitoredStopVisit || [];

    const passages = visits.map((v) => {
      const j = v.MonitoredVehicleJourney;
      return {
        ligne: j?.LineRef?.value,
        destination: j?.DestinationName?.[0]?.value,
        arrivee: j?.MonitoredCall?.ExpectedArrivalTime || j?.MonitoredCall?.ExpectedDepartureTime,
      };
    });

        passages.sort((a, b) => new Date(a.arrivee) - new Date(b.arrivee));
    res.status(200).json({ stop, passages });
  } catch (e) {
    res.status(500).json({ error: "Erreur serveur" });
  }
};