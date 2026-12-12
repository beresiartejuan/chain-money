CREATE TABLE `rate_limits` (
	`key` text PRIMARY KEY,
	`count` integer NOT NULL,
	`windowStart` integer NOT NULL,
	`windowMs` integer NOT NULL
);
