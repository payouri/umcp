import {
  type DefaultProfile,
  type Problem,
  ProfileNameSchema,
  type ServerState,
} from '@umcp/contracts';

/** The Profile of every server: it is in the default selector, never in the list. */
export const ALL_PROFILE = 'all';

/** Why a name cannot be a new Profile, in French; undefined when it can. */
export function profileNameError(
  name: string,
  existing: readonly string[],
): string | undefined {
  if (name === ALL_PROFILE) {
    return 'Le nom all est réservé : il désigne tous les Serveurs.';
  }
  if (!ProfileNameSchema.safeParse(name).success) {
    return 'Un nom ne prend que des lettres minuscules, des chiffres et des tirets, 32 caractères au plus.';
  }
  if (existing.includes(name)) return 'Un Profil porte déjà ce nom.';
  return undefined;
}

/** The members after one checkbox changed: added once, or removed, the rest kept. */
export function toggleMember(
  members: readonly string[],
  name: string,
  checked: boolean,
): string[] {
  if (!checked) return members.filter((member) => member !== name);
  return members.includes(name) ? [...members] : [...members, name];
}

/** The note beside a server's name in the composition editor. */
export function memberNote(state: ServerState | undefined): string | undefined {
  if (state === 'disabled') return 'Désactivé';
  if (state === 'failed') return 'En échec';
  return undefined;
}

/** The Problems a Profile carries, the ones its row shows. */
export function profileProblems(
  problems: readonly Problem[],
  name: string,
): Problem[] {
  return problems.filter(
    ({ carrier }) => carrier.kind === 'profile' && carrier.name === name,
  );
}

/**
 * The choices of the default selector: every Profile, then `all`, then the
 * current default when it names none of them (a default that no longer exists
 * stays visible, so the operator can see it and change it).
 */
export function defaultProfileOptions(
  profiles: readonly string[],
  current?: DefaultProfile['name'],
): string[] {
  const options = [...profiles, ALL_PROFILE];
  if (current !== undefined && !options.includes(current)) {
    options.push(current);
  }
  return options;
}
