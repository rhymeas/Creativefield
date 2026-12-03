/** ShortcutSheet: a grouped key reference (its own file, out of components.tsx). Each key is a chip; "+" between parts
 *  joins a combo (Ctrl+Shift+Z), a lone "+" is the key itself. Styles: .ds-shortcuts in components.css. */
export type ShortcutItem = { keys: string[]; label: string };
export type ShortcutGroup = { title: string; items: ShortcutItem[] };

/* ShortcutSheet: a grouped key reference. Each key is a chip; "+" inside a key joins a combo (Ctrl+Shift+Z). */
export function ShortcutSheet({ groups, note }: { groups: ShortcutGroup[]; note?: string }) {
  return (
    <div className="ds-shortcuts">
      {groups.map((g) => (
        <section key={g.title} className="ds-shortcuts__group">
          <h3 className="ds-shortcuts__title">{g.title}</h3>
          <dl className="ds-shortcuts__list">
            {g.items.map((item) => (
              <div key={item.label} className="ds-shortcuts__row">
                <dt className="ds-shortcuts__keys">
                  {item.keys.map((combo) => (
                    <span key={combo} className="ds-shortcuts__combo">
                      {combo.split(/(?<=.)\+(?=.)/).map((part, i) => (
                        <span key={i} className="ds-shortcuts__chip-wrap">
                          {i > 0 && <span className="ds-shortcuts__plus">+</span>}
                          <kbd className="ds-shortcuts__key">{part}</kbd>
                        </span>
                      ))}
                    </span>
                  ))}
                </dt>
                <dd className="ds-shortcuts__label">{item.label}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {note && <p className="ds-shortcuts__note">{note}</p>}
    </div>
  );
}
