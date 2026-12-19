const en = {
  title: "Profiles", newProfile: "New profile", name: "Profile name", startWith: "Start with", empty: "Empty ledger",
  backup: "Restore from a Granary backup or transfer", restore: "Could not restore this backup. The file may be damaged or incompatible.",
  verified: "Transfer verified and restored to a new profile. Open it from the list.",
  restored: "Backup restored to a new profile. Open it from the list.",
  demo: "Synthetic demo data", legacy: "Legacy spreadsheet CSVs", create: "Create profile", openButton: "Open",
  rename: "Rename", save: "Save", cancel: "Cancel", active: "Current profile", loading: "Opening profile…",
  open: "Granary could not open this profile. Try opening it again.", nameError: "Enter a profile name with up to 60 characters.",
  upgrade: "The upgrade failed. Your previous profile data is still in place. Open it in the previous version of Granary.",
  schema: "This profile’s database is incompatible with this version of Granary.",
  duplicate: "A profile with this name already exists.", import: "Granary could not read the spreadsheet exports. Select a folder with the monthly CSVs, plano-de-contas.csv, real.csv, and previsto.csv.",
  unavailable: "This profile is unavailable.", busy: "Granary is finishing another operation.",
};
const pt = {
  title: "Perfis", newProfile: "Novo perfil", name: "Nome do perfil", startWith: "Começar com", empty: "Lançamentos vazios",
  backup: "Restaurar de um backup ou exportação do Granary", restore: "Não foi possível restaurar este backup. O arquivo pode estar danificado ou ser incompatível.",
  verified: "Exportação verificada e restaurada em um novo perfil. Abra-o na lista.",
  restored: "Backup restaurado em um novo perfil. Abra-o na lista.",
  demo: "Dados de demonstração", legacy: "CSVs da planilha antiga", create: "Criar perfil", openButton: "Abrir",
  rename: "Renomear", save: "Salvar", cancel: "Cancelar", active: "Perfil atual", loading: "Abrindo o perfil…",
  open: "O Granary não conseguiu abrir este perfil. Tente abri-lo novamente.", nameError: "Digite um nome de perfil com até 60 caracteres.",
  upgrade: "A atualização falhou. Os dados anteriores do perfil foram preservados. Abra-o na versão anterior do Granary.",
  schema: "O banco de dados deste perfil é incompatível com esta versão do Granary.",
  duplicate: "Já existe um perfil com esse nome.", import: "Não foi possível ler os arquivos. Selecione a pasta com os CSVs mensais, plano-de-contas.csv, real.csv e previsto.csv.",
  unavailable: "Este perfil está indisponível.", busy: "O Granary está finalizando outra operação.",
};
const portuguese = navigator.language.toLowerCase().startsWith("pt");
const text = portuguese ? pt : en;
document.documentElement.lang = portuguese ? "pt-BR" : "en";
for (const node of document.querySelectorAll("[data-text]")) node.textContent = text[node.dataset.text];
const list = document.querySelector("#profiles");
const status = document.querySelector("#status");
const form = document.querySelector("#create");
list.setAttribute("aria-label", text.title);

function button(label, action) {
  const item = document.createElement("button");
  item.type = "button";
  item.textContent = label;
  item.addEventListener("click", action);
  return item;
}

async function run(action) {
  for (const element of document.querySelectorAll("button, input, select")) element.disabled = true;
  status.textContent = text.loading;
  try {
    const result = await action();
    const error = result.error === "name" ? "nameError" : result.error;
    status.textContent = error ? text[error] || text.unavailable : result.transfer ? text.verified : result.restored ? text.restored : "";
    if (result.ok) await render();
  } catch {
    status.textContent = text.unavailable;
  } finally {
    for (const element of document.querySelectorAll("button, input, select")) element.disabled = false;
  }
}

async function render() {
  const { profiles, activeId } = await window.profiles.list();
  list.replaceChildren();
  for (const profile of profiles) {
    const row = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = profile.name;
    if (activeId === profile.id) {
      const current = document.createElement("small");
      current.textContent = text.active;
      label.append(current);
    }
    function beginRename() {
      const input = document.createElement("input");
      input.value = profile.name;
      input.maxLength = 60;
      input.setAttribute("aria-label", text.name);
      const save = () => {
        const name = input.value;
        return run(() => window.profiles.rename(profile.id, name));
      };
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") void save();
        if (event.key === "Escape") showRow();
      });
      row.replaceChildren(input, button(text.save, save), button(text.cancel, showRow));
      input.focus();
      input.select();
    }
    function showRow() {
      row.replaceChildren(label, button(text.rename, beginRename), button(text.openButton, () => run(() => window.profiles.open(profile.id))));
    }
    showRow();
    list.append(row);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(form);
  void run(() => window.profiles.create(data.get("name"), data.get("mode")));
});
void render().catch(() => { status.textContent = text.unavailable; });
