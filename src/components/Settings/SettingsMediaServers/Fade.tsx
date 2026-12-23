import { Transition } from '@headlessui/react';

/** A dialog that fades in and out. */
const Fade = ({
  show,
  children,
}: {
  show: boolean;
  children: React.ReactNode;
}) => (
  <Transition
    as="div"
    show={show}
    enter="transition-opacity duration-300"
    enterFrom="opacity-0"
    enterTo="opacity-100"
    leave="transition-opacity duration-300"
    leaveFrom="opacity-100"
    leaveTo="opacity-0"
  >
    {children}
  </Transition>
);

export default Fade;
