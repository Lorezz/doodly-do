import React, { useState, useEffect } from "react";

export default function Hello() {
	const [value, setValue] = useState(Date.now());
	useEffect(() => {
		const timer = setTimeout(() => {
			setValue(Date.now());
		}, 1000);
		return () => clearTimeout(timer);
	}, []);

	return (
		<div className="p-4 border rounded-md">
			<h1>Hello, World!</h1>
			<p>
				It's{" "}
				{new Intl.DateTimeFormat("en-US", {
					dateStyle: "full",
					timeStyle: "short",
				}).format(value)}
			</p>
		</div>
	);
}
