export function AuroraOrb() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative isolate mx-auto grid h-[185px] w-[260px] place-items-center sm:h-56 sm:w-[292px] xl:h-[246px]"
    >
      <span className="aurora-orb-halo absolute -inset-x-6 inset-y-0 rounded-full opacity-80 sm:-inset-x-14 sm:-bottom-4 sm:top-1" />
      <span className="aurora-orb-shadow absolute bottom-4 h-3 w-24 rounded-full sm:bottom-5" />
      <div className="aurora-orb-float relative h-[153px] w-[141px] scale-80 sm:scale-100 xl:scale-105">
        <div className="aurora-orb relative size-full overflow-hidden">
          <span className="aurora-orb-sheen absolute top-2 left-3.5 h-[114px] w-[61px] rounded-full opacity-65" />
          <span className="aurora-orb-blush absolute right-3.5 bottom-4 size-11 rounded-full opacity-70" />
        </div>
        <span className="aurora-orb-satellite absolute top-9 -right-5 size-[11px] rounded-full" />
      </div>
    </div>
  );
}
