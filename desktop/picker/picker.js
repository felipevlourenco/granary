const en = {
  title: "Profiles", newProfile: "New profile", name: "Profile name", startWith: "Start with", empty: "Empty ledger",
  backup: "Restore from a Granary backup or transfer", restore: "Could not restore this backup. The file may be damaged or incompatible.",
  verified: "Transfer verified and restored to a new profile. Open it from the list.",
  restored: "Backup restored to a new profile. Open it from the list.",
  demo: "Synthetic demo data", legacy: "Legacy spreadsheet CSVs", create: "Create profile", openButton: "Open",
  rename: "Rename", save: "Save", cancel: "Cancel", active: "Current profile", loading: "Opening profile…",
  open: "Granary could not open this profile. Try opening it again.", nameError: "Enter a profile name with up to 60 characters.",
  duplicate: "A profile with this name already exists.", import: "Granary could not read the spreadsheet exports. Select a folder with the monthly CSVs, plano-de-contas.csv, real.csv, and previsto.csv.",
  unavailable: "This profile is unavailable.", busy: "Granary is finishing another operation.",
  mirror: "Read-only Granaflow mirror", syncOrigin: "Granaflow HTTPS origin", accessToken: "Read-only access token",
  syncNow: "Sync now", access: "Access…", forget: "Forget token",
  syncSetup: "Enter the Granaflow HTTPS origin and a valid read-only token.",
  sync: "Sync failed. Check the connection and token. Any existing snapshot is still available.",
  syncToken: "Add a read-only token in Access to resume syncing.",
  synced: "Snapshot verified. Open the mirror from the profile list.",
  current: "The mirror already has the latest snapshot.",
  credential: "Token saved. Choose Sync now when you’re ready.",
  disconnected: "Token removed. The last snapshot is available offline.",
};
const pt = {
  title: "Perfis", newProfile: "Novo perfil", name: "Nome do perfil", startWith: "Começar com", empty: "Lançamentos vazios",
  backup: "Restaurar de um backup ou exportação do Granary", restore: "Não foi possível restaurar este backup. O arquivo pode estar danificado ou ser incompatível.",
  verified: "Exportação verificada e restaurada em um novo perfil. Abra-o na lista.",
  restored: "Backup restaurado em um novo perfil. Abra-o na lista.",
  demo: "Dados de demonstração", legacy: "CSVs da planilha antiga", create: "Criar perfil", openButton: "Abrir",
  rename: "Renomear", save: "Salvar", cancel: "Cancelar", active: "Perfil atual", loading: "Abrindo o perfil…",
  open: "O Granary não conseguiu abrir este perfil. Tente abri-lo novamente.", nameError: "Digite um nome de perfil com até 60 caracteres.",
  duplicate: "Já existe um perfil com esse nome.", import: "Não foi possível ler os arquivos. Selecione a pasta com os CSVs mensais, plano-de-contas.csv, real.csv e previsto.csv.",
  unavailable: "Este perfil está indisponível.", busy: "O Granary está finalizando outra operação.",
  mirror: "Espelho do Granaflow somente para leitura", syncOrigin: "Origem HTTPS do Granaflow", accessToken: "Token de acesso somente para leitura",
  syncNow: "Sincronizar", access: "Acesso…", forget: "Esquecer token",
  syncSetup: "Informe a origem HTTPS do Granaflow e um token válido de leitura.",
  sync: "A sincronização falhou. Verifique a conexão e o token. O último snapshot continua disponível.",
  syncToken: "Adicione um token de leitura em Acesso para retomar a sincronização.",
  synced: "Snapshot verificado. Abra o espelho na lista de perfis.",
  current: "O espelho já tem o snapshot mais recente.",
  credential: "Token salvo. Escolha Sincronizar quando quiser atualizar.",
  disconnected: "Token removido. O último snapshot está disponível offline.",
};
const portuguese = navigator.language.toLowerCase().startsWith("pt");
const text = portuguese ? pt : en;
document.documentElement.lang = portuguese ? "pt-BR" : "en";
for (const node of document.querySelectorAll("[data-text]")) node.textContent = text[node.dataset.text];
const list = document.querySelector("#profiles");
const status = document.querySelector("#status");
const form = document.querySelector("#create");
const mode = document.querySelector("#mode");
const token = document.querySelector("#token");
const sourceFields = form.querySelectorAll("label[for=origin], #origin, label[for=token], #token");
list.setAttribute("aria-label", text.title);

function updateSourceFields() {
  const isMirror = mode.value === "mirror";
  for (const field of sourceFields) {
    field.hidden = !isMirror;
    if (field.tagName === "INPUT") {
      field.disabled = !isMirror;
      field.required = isMirror;
    }
  }
  if (!isMirror) token.value = "";
}
mode.addEventListener("change", updateSourceFields);
updateSourceFields();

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
    const message = ["synced", "current", "credential", "disconnected", "transfer", "restored"].find((key) => result[key]);
    status.textContent = error ? text[error] || text.unavailable : message ? text[message === "transfer" ? "verified" : message] : "";
    if (result.ok) await render();
  } catch {
    status.textContent = text.unavailable;
  } finally {
    for (const element of document.querySelectorAll("button, input, select")) element.disabled = false;
    updateSourceFields();
  }
}

async function render() {
  const { profiles, activeId } = await window.profiles.list();
  list.replaceChildren();
  for (const profile of profiles) {
    const row = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = profile.name;
    if (profile.kind === "mirror") {
      const source = document.createElement("small");
      source.textContent = `${text.mirror} · ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(profile.cutoff))}`;
      label.append(source);
    }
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
    function editAccess() {
      const input = document.createElement("input");
      input.type = "password";
      input.maxLength = 2048;
      input.autocomplete = "off";
      input.setAttribute("aria-label", text.accessToken);
      const save = () => {
        const value = input.value;
        input.value = "";
        return run(() => window.profiles.credential(profile.id, value));
      };
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") void save();
        if (event.key === "Escape") showRow();
      });
      row.replaceChildren(input, button(text.save, save),
        button(text.forget, () => run(() => window.profiles.credential(profile.id, null))), button(text.cancel, showRow));
      input.focus();
    }
    function showRow() {
      row.replaceChildren(label, button(text.rename, beginRename), button(text.openButton, () => run(() => window.profiles.open(profile.id))));
      if (profile.kind === "mirror") {
        row.append(button(text.syncNow, () => run(() => window.profiles.sync(profile.id))), button(text.access, editAccess));
      }
    }
    showRow();
    list.append(row);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const source = mode.value === "mirror" ? { origin: data.get("origin"), token: data.get("token") } : undefined;
  token.value = "";
  void run(() => window.profiles.create(data.get("name"), data.get("mode"), source));
});
void render().catch(() => { status.textContent = text.unavailable; });
