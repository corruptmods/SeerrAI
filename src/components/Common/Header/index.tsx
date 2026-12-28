interface HeaderProps {
  extraMargin?: number;
  subtext?: React.ReactNode;
  children: React.ReactNode;
}

const Header = ({ children, extraMargin = 0, subtext }: HeaderProps) => {
  return (
    <div className="mt-8 mb-2 md:flex md:items-center md:justify-between lg:mb-0">
      <div className={`min-w-0 flex-1 mx-${extraMargin}`}>
        <h2
          className="text-2xl leading-7 font-bold wrap-break-word text-gray-100 sm:overflow-visible sm:text-4xl sm:leading-9"
          data-testid="page-header"
        >
          <span className="text-overseerr">{children}</span>
        </h2>
        {subtext && <div className="mt-2 text-gray-400">{subtext}</div>}
      </div>
    </div>
  );
};

export default Header;
