import ModalTransition from '@app/components/Common/ModalTransition';

/** A dialog that fades in and out. */
const Fade = ({
  show,
  children,
}: {
  show: boolean;
  children: React.ReactNode;
}) => <ModalTransition show={show}>{children}</ModalTransition>;

export default Fade;
