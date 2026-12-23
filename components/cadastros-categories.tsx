"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useRef, useState, useTransition, ViewTransition } from "react";
import { Alert, Button, IconButton, Menu, MenuItem, MenuSeparator, Modal, Select, Tag, TextField, Switch } from "tintora";
import {
  archiveCategoryAction,
  type CadastroState,
  mergeCategoryAction,
  moveCategories,
  removeCategory,
  removeGroup,
  renameCategoryAction,
  renameGroupAction,
  restoreCategoryAction,
  saveCategory,
} from "@/app/cadastros/actions";
import type { CategoriesPage, CategoryRow, GroupRow } from "@/lib/domain/categories";
import "./cadastros-form.scss";
import "./cadastros-categories.scss";

const NEW_GROUP = "__new";

/** The form for a new category, or for editing one (`category`): the app's own ones only have a name. */
export function CategoryForm({
  category,
  groups,
  onClose,
  defaultName,
  defaultKind = "expense",
  onCreated,
}: {
  category: CategoryRow | null;
  groups: { id: number; name: string; income: boolean }[];
  onClose: () => void;
  defaultName?: string; // a new category from a picker: what was typed there
  defaultKind?: "income" | "expense"; // …and the type the picker was on
  onCreated?: (created: { id: number; name: string; group: string; groupId: number; kind: "income" | "expense" }) => void;
}) {
  const t = useTranslations("setup");
  const expenseGroups = groups.filter((g) => !g.income);
  const [kind, setKind] = useState<"income" | "expense">(category ? (category.kind === "income" ? "income" : "expense") : defaultKind);
  const [groupId, setGroupId] = useState<string>(String(category?.groupId ?? expenseGroups[0]?.id ?? NEW_GROUP));
  const [paidOnce, setPaidOnce] = useState(category?.paidOnce ?? false);
  const [, startForm] = useTransition();
  const [state, submit, pending] = useActionState(async (_: CadastroState, formData: FormData) => {
    const result = await saveCategory(_, formData);
    if (result.ok) {
      onClose();
      if (result.created) onCreated?.({ ...result.created, kind });
    }
    return result;
  }, { ok: false });
  const full = !category?.own; // a name only, for the app's own
  const typeLocked = !!category?.locked;

  return (
    <Modal
      open
      onClose={onClose}
      title={t(category ? "editCategory" : "newCategory")}
      closeLabel={t("close")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button variant="primary" type="submit" form="category-form" loading={pending}>
            {t("save")}
          </Button>
        </>
      }
    >
      <form
        id="category-form"
        className="cadastros-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation(); // opened from inside another form (the transaction's): it must not submit too
          const formData = new FormData(event.currentTarget);
          startForm(() => submit(formData));
        }}
      >
        {state.error && <Alert status="error" title={state.error} />}
        {category && <input type="hidden" name="id" value={category.id} />}
        <TextField label={t("name")} name="name" defaultValue={category?.name ?? defaultName} error={state.fields?.name} autoComplete="off" data-autofocus />
        {full ? (
          <>
            <input type="hidden" name="paidOnce" value={String(kind === "expense" && paidOnce)} />
            <div className="cadastros-form__field">
              <span className="cadastros-form__label">{t("type")}</span>
              <Select aria-label={t("type")} name="kind" options={(["expense", "income"] as const).map((value) => ({ value, label: t(`categoryKind.${value}`) }))} value={kind} onValueChange={setKind} disabled={typeLocked} />
              {typeLocked && <span className="cadastros-form__note">{t("typeLocked")}</span>}
              {state.fields?.kind && <span className="cadastros-form__note">{state.fields.kind}</span>}
            </div>
            {kind === "expense" ? (
              <>
                <div className="cadastros-form__field">
                  <span className="cadastros-form__label">{t("group")}</span>
                  <Select
                    aria-label={t("group")}
                    name="groupId"
                    options={[...expenseGroups.map((g) => ({ value: String(g.id), label: g.name })), ...(category ? [] : [{ value: NEW_GROUP, label: t("newGroupOption") }])]}
                    value={groupId}
                    onValueChange={setGroupId}
                  />
                  {state.fields?.groupId && <span className="cadastros-form__note">{state.fields.groupId}</span>}
                </div>
                {groupId === NEW_GROUP && <TextField label={t("newGroupName")} name="newGroup" autoComplete="off" error={state.fields?.newGroup} />}
                <div className="cadastros-form__field">
                  <span className="cadastros-form__switch">
                    <Switch aria-label={t("paidOnce")} checked={paidOnce} onCheckedChange={setPaidOnce} />
                    <span aria-hidden="true">{t("paidOnce")}</span>
                  </span>
                  <span className="cadastros-form__note">{t("paidOnceNote")}</span>
                </div>
              </>
            ) : (
              <p className="cadastros-form__note">{t("incomeGroup")}</p>
            )}
          </>
        ) : (
          <p className="cadastros-form__note">{t("builtInCategory")}</p>
        )}
      </form>
    </Modal>
  );
}

function Confirm({ title, description, label, run, onClose }: { title: string; description: string; label: string; run: () => Promise<CadastroState>; onClose: () => void }) {
  const t = useTranslations("setup");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      role="alertdialog"
      size="sm"
      title={title}
      closeLabel={t("close")}
      description={description}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} data-autofocus>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            className="button--destructive"
            loading={pending}
            onClick={() =>
              start(async () => {
                const result = await run();
                if (result.ok) onClose();
                else setError(result.error);
              })
            }
          >
            {label}
          </Button>
        </>
      }
    >
      {error && <Alert status="error" title={error} />}
    </Modal>
  );
}

/** "Mesclar em…": pick a category of the same type; the launches and the Previsto move there. */
function MergeDialog({ source, targets, onClose }: { source: CategoryRow; targets: { value: string; label: string }[]; onClose: () => void }) {
  const t = useTranslations("setup");
  const [target, setTarget] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const name = targets.find((option) => option.value === target)?.label;
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={t("mergeTitle", { name: source.name })}
      closeLabel={t("close")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            loading={pending}
            disabled={!target}
            onClick={() =>
              start(async () => {
                const result = await mergeCategoryAction(source.id, Number(target));
                if (result.ok) onClose();
                else setError(result.error);
              })
            }
          >
            {t("merge")}
          </Button>
        </>
      }
    >
      <div className="cadastros-form">
        {error && <Alert status="error" title={error} />}
        <div className="cadastros-form__field">
          <span className="cadastros-form__label">{t("mergeTarget")}</span>
          <Select aria-label={t("mergeTarget")} options={targets} value={target} onValueChange={setTarget} placeholder={t("choose")} />
        </div>
        <p className="cadastros-form__note" aria-live="polite">
          {t("mergeNote", { launches: source.launches, planned: source.planned, target: name ?? t("mergeChosen"), name: source.name })}
        </p>
      </div>
    </Modal>
  );
}

function InlineName({ value, editing, onDone, save }: { value: string; editing: boolean; onDone: () => void; save: (name: string) => void }) {
  const t = useTranslations("setup");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) ref.current?.select();
  }, [editing]);
  if (!editing) return <span className="cadastros-categories__label">{value}</span>;
  const finish = (commit: boolean) => {
    const next = ref.current?.value.trim() ?? value;
    onDone();
    if (commit && next && next !== value) save(next);
  };
  return (
    <input
      ref={ref}
      className="cadastros-categories__rename"
      aria-label={t("renameLabel", { name: value })}
      defaultValue={value}
      autoFocus
      maxLength={60}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
    />
  );
}

/** "Cadastros › Categorias": the groups with their categories, and the archived ones. */
export function CadastrosCategories({ page, showArchived }: { page: CategoriesPage; showArchived: boolean }) {
  const t = useTranslations("setup");
  const launches = (c: CategoryRow) => t("launches", { count: c.launches });
  const [editing, setEditing] = useState<CategoryRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<CategoryRow | null>(null);
  const [merging, setMerging] = useState<CategoryRow | null>(null);
  const [deletingGroup, setDeletingGroup] = useState<GroupRow | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null); // "c12" or "g3"
  const [dragging, setDragging] = useState<number | null>(null);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  // A reorder shows at once, in a transition so the rows glide; the server's copy replaces it.
  const [order, setOrder] = useState<{ groupId: number; ids: number[] } | null>(null);
  const [seen, setSeen] = useState(page);
  if (seen !== page) {
    setSeen(page);
    setOrder(null);
  }
  const rows = (g: GroupRow) => (order?.groupId === g.id ? order.ids.flatMap((id) => g.categories.filter((c) => c.id === id)) : g.categories);

  const run = (action: () => Promise<CadastroState>) =>
    start(async () => {
      const result = await action();
      setError(result.ok ? undefined : result.error);
    });

  const reorder = (g: GroupRow, from: number, to: number) => {
    if (from === to) return;
    const ids = rows(g).map((c) => c.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    startTransition(() => setOrder({ groupId: g.id, ids }));
    start(async () => {
      const result = await moveCategories(g.id, ids);
      if (!result.ok) startTransition(() => setOrder(null));
      setError(result.ok ? undefined : result.error);
    });
  };

  if (showArchived) {
    return (
      <div className="cadastros-categories">
        {error && <Alert status="error">{error}</Alert>}
        {page.archived.length === 0 ? (
          <p className="cadastros-categories__empty">{t("noArchivedCategories")}</p>
        ) : (
          <ul className="cadastros-categories__list" aria-label={t("archivedCategories")}>
            {page.archived.map((c) => (
              <li key={c.id} className="cadastros-categories__row" data-archived>
                <span className="cadastros-categories__name">
                  <span>
                    {c.name}
                    <small>{c.group}</small>
                  </span>
                </span>
                <span className="cadastros-categories__launches">{launches(c)}</span>
                <Button variant="secondary" size="small" loading={pending} onClick={() => run(() => restoreCategoryAction(c.id))}>
                  {t("restore")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="cadastros-categories" aria-busy={pending}>
      <div className="cadastros-categories__bar">
        <Button variant="primary" size="small" data-tour="setup-add-categories" onClick={() => setEditing("new")}>
          {t("addCategory")}
        </Button>
      </div>
      {error && <Alert status="error">{error}</Alert>}
      {page.groups.map((g) => {
        const list = rows(g);
        return (
          <section key={g.id} className="cadastros-categories__group" aria-label={g.name}>
            <header className="cadastros-categories__group-header">
              <h3 className="cadastros-categories__group-name" onDoubleClick={() => !g.income && setRenaming(`g${g.id}`)}>
                <InlineName value={g.name} editing={renaming === `g${g.id}`} onDone={() => setRenaming(null)} save={(name) => run(() => renameGroupAction(g.id, name))} />
              </h3>
              {!g.income && (
                <Menu trigger={<IconButton icon="⋯" aria-label={t("groupActions", { name: g.name })} size="small" />} aria-label={t("groupActions", { name: g.name })} align="end">
                  <MenuItem onSelect={() => setRenaming(`g${g.id}`)}>{t("rename")}</MenuItem>
                  {g.total === 0 && (
                    <MenuItem destructive onSelect={() => setDeletingGroup(g)}>
                      {t("deleteGroup")}
                    </MenuItem>
                  )}
                </Menu>
              )}
            </header>
            {list.length === 0 ? (
              <p className="cadastros-categories__empty">{t("emptyGroup")}</p>
            ) : (
              <ul className="cadastros-categories__list" aria-label={t("categoriesOf", { group: g.name })}>
                {list.map((c, i) => (
                  <ViewTransition key={c.id}>
                    <li
                      className="cadastros-categories__row"
                      draggable={renaming !== `c${c.id}`}
                      tabIndex={0}
                      data-dragging={dragging === c.id || undefined}
                      onKeyDown={(e) => e.key === "F2" && setRenaming(`c${c.id}`)}
                      onDragStart={() => setDragging(c.id)}
                      onDragEnd={() => setDragging(null)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        const from = list.findIndex((m) => m.id === dragging);
                        setDragging(null);
                        if (from >= 0) reorder(g, from, i);
                      }}
                    >
                      <span className="cadastros-categories__name" onDoubleClick={() => setRenaming(`c${c.id}`)}>
                        <span className="cadastros-categories__grip" aria-hidden="true">
                          ⠿
                        </span>
                        <InlineName value={c.name} editing={renaming === `c${c.id}`} onDone={() => setRenaming(null)} save={(name) => run(() => renameCategoryAction(c.id, name))} />
                        {c.own && <Tag variant="card">{t("builtIn")}</Tag>}
                      </span>
                      <span className="cadastros-categories__launches">{launches(c)}</span>
                      <Menu trigger={<IconButton icon="⋯" aria-label={t("actionsFor", { name: c.name })} size="small" />} aria-label={t("actionsFor", { name: c.name })} align="end">
                        <MenuItem onSelect={() => setEditing(c)}>{t("edit")}</MenuItem>
                        <MenuItem onSelect={() => setRenaming(`c${c.id}`)}>{t("renameF2")}</MenuItem>
                        <MenuItem disabled={i === 0} onSelect={() => reorder(g, i, i - 1)}>
                          {t("moveUp")}
                        </MenuItem>
                        <MenuItem disabled={i === list.length - 1} onSelect={() => reorder(g, i, i + 1)}>
                          {t("moveDown")}
                        </MenuItem>
                        {!c.own && <MenuSeparator />}
                        {!c.own && <MenuItem onSelect={() => setMerging(c)}>{t("mergeInto")}</MenuItem>}
                        {!c.own && <MenuItem onSelect={() => run(() => archiveCategoryAction(c.id))}>{t("archive")}</MenuItem>}
                        {!c.own && !c.locked && (
                          <MenuItem destructive onSelect={() => setDeleting(c)}>
                            {t("delete")}
                          </MenuItem>
                        )}
                      </Menu>
                    </li>
                  </ViewTransition>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      <p className="cadastros-categories__note">
        {t("categoriesNote")}
      </p>

      {editing && <CategoryForm key={editing === "new" ? "new" : editing.id} category={editing === "new" ? null : editing} groups={page.groups} onClose={() => setEditing(null)} />}
      {merging && (
        <MergeDialog
          key={merging.id}
          source={merging}
          targets={page.groups.flatMap((g) => g.categories.filter((c) => c.id !== merging.id && !c.own && c.kind === merging.kind).map((c) => ({ value: String(c.id), label: `${g.name} › ${c.name}` })))}
          onClose={() => setMerging(null)}
        />
      )}
      {deleting && (
        <Confirm
          title={t("deleteTitle", { name: deleting.name })}
          description={t("deleteCategoryText")}
          label={t("delete")}
          run={() => removeCategory(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      )}
      {deletingGroup && (
        <Confirm title={t("deleteGroupTitle", { name: deletingGroup.name })} description={t("deleteGroupText")} label={t("delete")} run={() => removeGroup(deletingGroup.id)} onClose={() => setDeletingGroup(null)} />
      )}
    </div>
  );
}
