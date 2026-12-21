import { Link } from 'wouter';
import { useGuardedLink } from './leave-guard.tsx';
import { cn } from './lib/utils.ts';

/**
 * The icon of `icon.svg`, inline so it needs no request. Its colors are the `--icon-*` tokens,
 * the same in both themes. `brand.test.tsx` fails when it drifts from the file.
 */
export function BrandIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={cn('size-[26px] shrink-0', className)}
    >
      <defs>
        <filter id="brand-halo" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect width="32" height="32" rx="7" className="fill-(--icon-tile)" />
      <rect
        x="2.5"
        y="2.5"
        width="27"
        height="27"
        rx="5.5"
        fill="none"
        className="stroke-(--icon-mark)"
        strokeWidth="1.5"
      />
      <path
        d="M10.5 9.5v7a5.5 5.5 0 0 0 11 0v-7"
        fill="none"
        className="stroke-(--icon-mark)"
        strokeWidth="3"
        strokeLinecap="round"
        filter="url(#brand-halo)"
      />
    </svg>
  );
}

/** « umcp » from `docs/design/wordmark.svg`, drawn as paths, in the text color. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 -1130 4800 1620"
      aria-hidden="true"
      className={cn('h-[18px] w-auto shrink-0 fill-current', className)}
    >
      <path d="M463 22Q320 22 237 -77Q155 -176 155 -368V-1092H428V-409Q428 -292 465 -252Q503 -213 575 -213Q645 -213 698 -255Q752 -297 777 -352V-1092H1052V0H812L785 -412L799 -329Q786 -225 747 -146Q707 -67 638 -22Q569 22 463 22Z M1261 0V-1092H1474L1493 -776L1483 -795Q1496 -943 1566 -1029Q1635 -1114 1742 -1114Q1799 -1114 1838 -1087Q1878 -1059 1899 -996Q1919 -933 1913 -827L1910 -765V0H1705V-755Q1705 -820 1687 -849Q1670 -879 1631 -879Q1587 -879 1551 -847Q1515 -816 1495 -742V0ZM2118 0V-755Q2118 -816 2101 -848Q2083 -879 2041 -879Q1994 -879 1960 -846Q1925 -813 1910 -742L1872 -701L1903 -778Q1915 -933 1986 -1023Q2057 -1114 2174 -1114Q2261 -1114 2306 -1047Q2352 -979 2352 -836V0Z M3036 19Q2874 19 2761 -52Q2648 -124 2589 -252Q2531 -381 2531 -550Q2531 -726 2591 -852Q2651 -977 2762 -1045Q2873 -1112 3023 -1112Q3177 -1112 3278 -1053Q3379 -993 3429 -893Q3479 -793 3477 -669H3208Q3208 -723 3196 -764Q3184 -805 3160 -833Q3137 -862 3103 -876Q3069 -891 3024 -891Q2909 -891 2856 -804Q2803 -716 2803 -555Q2803 -374 2863 -288Q2923 -203 3040 -203Q3085 -203 3124 -217Q3162 -231 3186 -261Q3211 -291 3211 -337H3474Q3477 -229 3421 -149Q3365 -69 3266 -25Q3166 19 3036 19Z M3755 403V-1091H4024L4029 -929V-272L4016 -194L4029 1V403ZM4342 -1112Q4448 -1112 4533 -1050Q4618 -987 4667 -866Q4717 -744 4717 -565Q4717 -385 4659 -256Q4601 -126 4504 -57Q4406 13 4287 13Q4219 13 4164 -16Q4108 -44 4071 -95Q4033 -147 4018 -216L3968 -284L4026 -359Q4037 -311 4063 -279Q4090 -247 4126 -231Q4162 -215 4202 -215Q4272 -215 4326 -255Q4380 -294 4411 -372Q4441 -450 4441 -565Q4441 -731 4386 -808Q4331 -884 4229 -884Q4193 -884 4150 -864Q4107 -845 4073 -809Q4039 -773 4029 -723L4018 -784L4028 -841Q4045 -922 4086 -983Q4127 -1043 4191 -1078Q4255 -1112 4342 -1112Z" />
    </svg>
  );
}

/** The icon and the logotype side by side, 8 px apart. The name is read once, by the label. */
export function Brand({
  className,
  to,
}: {
  className?: string;
  /** Makes the brand a link to this path. */
  to?: string;
}) {
  const leave = useGuardedLink(to ?? '/');
  const content = (
    <>
      <BrandIcon />
      <Wordmark />
    </>
  );
  const classes = cn('flex items-center gap-2', className);
  if (to === undefined) {
    return (
      <div className={classes}>
        <span className="sr-only">umcp</span>
        {content}
      </div>
    );
  }
  return (
    <Link
      href={to}
      onClick={leave}
      aria-label="umcp"
      className={cn(classes, 'focus-ring rounded-(--radius) outline-none')}
    >
      {content}
    </Link>
  );
}
