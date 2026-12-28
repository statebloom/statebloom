// `<sb-command>` and `mountCommand` driven by real input while the rows change under the highlight.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { type CommandItem, defineCommand, mountCommand } from './command-element.js';

beforeAll(() => defineCommand('sb-command'));

afterEach(() => {
  document.body.replaceChildren();
});

const row = (id: string): CommandItem => ({ id, label: id });
const A = row('a');
const B = row('b');

/** The two ways to show a command list, with a way to give each other rows. */
const hosts = [
  [
    'sb-command',
    (items: readonly CommandItem[], ran: string[]) => {
      const command = document.createElement('sb-command');
      command.addEventListener('item-activate', ({ detail }) => ran.push(detail.item.id));
      Object.assign(command, { label: 'Commands', items });
      document.body.append(command);
      return {
        element: command as HTMLElement,
        setItems: (next: readonly CommandItem[]) => void Object.assign(command, { items: next }),
      };
    },
  ],
  [
    'mountCommand',
    (items: readonly CommandItem[], ran: string[]) => {
      const element = document.createElement('div');
      document.body.append(element);
      const options = {
        label: 'Commands',
        onItemActivate: ({ item }: { item: CommandItem }) => void ran.push(item.id),
      };
      const handle = mountCommand(element, { ...options, items });
      return {
        element: element as HTMLElement,
        setItems: (next: readonly CommandItem[]) => handle.configure({ ...options, items: next }),
      };
    },
  ],
] as const;

async function open(mount: (typeof hosts)[number][1], items: readonly CommandItem[]) {
  const ran: string[] = [];
  const { element, setItems } = mount(items, ran);
  await expect.poll(() => element.querySelector('input')).not.toBeNull();
  const input = element.querySelector('input')!;
  await userEvent.click(input);
  const rows = (): HTMLButtonElement[] => [...element.querySelectorAll('button')];
  /** The label of the row `aria-activedescendant` names. */
  const active = (): string | null => {
    const id = input.getAttribute('aria-activedescendant');
    if (id === null) return null;
    return (
      rows()
        .find((button) => button.id === id)
        ?.textContent?.trim() ?? `gone:${id}`
    );
  };
  const change = async (next: readonly CommandItem[]): Promise<void> => {
    setItems(next);
    await expect.poll(() => rows().length).toBe(next.length);
  };
  return { active, change, ran };
}

describe.each(hosts)('%s: the highlight across a change of rows', (_name, mount) => {
  it('follows its item, so Enter runs the row that was highlighted', async () => {
    const { active, change, ran } = await open(mount, [A, B]);
    await userEvent.keyboard('{ArrowDown}');
    await change([row('new'), { ...A }, { ...B }]);
    expect(active()).toBe('b');
    await userEvent.keyboard('{Enter}');
    expect(ran).toEqual(['b']);
  });

  it('goes to the first row when its item is gone', async () => {
    const { active, change, ran } = await open(mount, [A, B]);
    await userEvent.keyboard('{ArrowDown}');
    await change([row('new'), A]);
    expect(active()).toBe('new');
    await userEvent.keyboard('{Enter}');
    expect(ran).toEqual(['new']);
  });
});

describe.each(hosts)('%s: arrows on an empty list', (_name, mount) => {
  it.each(['{ArrowDown}', '{ArrowUp}'])(
    'leaves the first row highlighted once rows arrive after %s',
    async (arrow) => {
      const { active, change, ran } = await open(mount, []);
      await userEvent.keyboard(arrow);
      expect(active()).toBeNull();
      await change([row('new'), row('other')]);
      expect(active()).toBe('new');
      await userEvent.keyboard('{Enter}');
      expect(ran).toEqual(['new']);
    }
  );
});

describe('sb-command: the cost of the default filter', () => {
  it("builds each item's search text once, whatever is typed", async () => {
    let builds = 0;
    const counted = (label: string): CommandItem => ({
      id: label,
      label,
      // Only the filter reads the keywords.
      get keywords() {
        builds += 1;
        return ['shut'];
      },
    });
    const { active } = await open(hosts[0][1], [counted('Close'), counted('Open')]);
    await userEvent.keyboard('shu');
    expect(builds).toBe(2);
    expect(active()).toBe('Close');
  });
});
