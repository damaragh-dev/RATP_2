// api/stations.js : les stations de la ligne 2, de Porte Dauphine à Nation
const STATIONS = [
  ["Porte Dauphine", 22111, 463256],
  ["Victor Hugo", 22109, 463322],
  ["Charles de Gaulle - Étoile", 22094, 463043],
  ["Ternes", 22108, 463266],
  ["Courcelles", 22121, 463154],
  ["Monceau", 22117, 463240],
  ["Villiers", 22106, 462988],
  ["Rome", 22110, 463296],
  ["Place de Clichy", 22115, 463252],
  ["Blanche", 22125, 463113],
  ["Pigalle", 22114, 463088],
  ["Anvers", 22123, 463120],
  ["Barbès - Rochechouart", 22127, 463094],
  ["La Chapelle", 22119, 462982],
  ["Stalingrad", 22107, 463009],
  ["Jaurès", 22118, 462981],
  ["Colonel Fabien", 22120, 462984],
  ["Belleville", 22128, 463111],
  ["Couronnes", 22126, 462983],
  ["Ménilmontant", 22116, 463243],
  ["Père Lachaise", 22112, 463285],
  ["Philippe Auguste", 22113, 463230],
  ["Alexandre Dumas", 22122, 463117],
  ["Avron", 22124, 463125],
  ["Nation", 22072, 463067]
];

module.exports = (req, res) => {
  res.status(200).json({
    ligne: "2",
    stations: STATIONS.map(([nom, ...ids]) => ({
      nom,
      arrets: ids.map(id => `STIF:StopPoint:Q:${id}:`)
    }))
  });
};