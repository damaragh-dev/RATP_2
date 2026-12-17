function updateClocks() {
  const time = new Date().toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit"
  });

  document.querySelectorAll(".clock").forEach(clock => {
    clock.textContent = time;
  });
}

function displayMinutes(id, minutes) {
  const element = document.getElementById(id);
  if (!element) return;

  element.textContent = Number.isFinite(minutes) ? minutes : "--";
}

async function loadBoard(station) {
  try {
    const response = await fetch(`/api/passages?station=${station}`);
    const data = await response.json();

    if (!response.ok) throw new Error(data.error);

    displayMinutes(`${station}-first`, data.passages?.[0]?.minutes);
    displayMinutes(`${station}-second`, data.passages?.[1]?.minutes);

  } catch (error) {
    console.error(`Erreur ${station}:`, error);

    displayMinutes(`${station}-first`, null);
    displayMinutes(`${station}-second`, null);
  }
}
async function loadTraffic() {
  try {
    const response = await fetch("/api/trafic");
    const data = await response.json();

    if (!response.ok) {
      throw new Error("Erreur trafic");
    }

    ["dauphine", "nation"].forEach(station => {
       document.getElementById(`${station}-status`).textContent =data.statut;
       document.getElementById(`${station}-message`).textContent = data.message;
    });
  } catch (error) { 
    console.error("erreur trafic :", error);
  }
  }


async function refreshBoards() {
  await Promise.all([
    loadBoard("dauphine"),
    loadBoard("nation"),
    loadTraffic()
  ]);
}

updateClocks();
refreshBoards();

setInterval(updateClocks, 1000);
setInterval(refreshBoards, 60000);