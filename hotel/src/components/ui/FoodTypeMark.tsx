import { FoodType } from '../../shared/types';

export function FoodTypeMark({ foodType }: { foodType: FoodType }) {
  if (foodType === FoodType.VEG) {
    return (
      <span
        title="Vegetarian"
        aria-label="Vegetarian"
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border border-[#15803D] bg-white"
      >
        <span className="h-2 w-2 rounded-full bg-[#15803D]" />
      </span>
    );
  }
  if (foodType === FoodType.EGG) {
    return (
      <span
        title="Contains Egg"
        aria-label="Contains Egg"
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border border-[#B45309] bg-white"
      >
        <span className="h-2 w-2 rounded-full bg-[#B45309]" />
      </span>
    );
  }
  return (
    <span
      title="Non-Vegetarian"
      aria-label="Non-Vegetarian"
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border border-[#B91C1C] bg-white"
    >
      <svg viewBox="0 0 10 10" className="h-2.5 w-2.5 fill-[#B91C1C]" aria-hidden="true">
        <polygon points="5,1.5 9,8.5 1,8.5" />
      </svg>
    </span>
  );
}
