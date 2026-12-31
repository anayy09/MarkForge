# Compound interest

Money left in an account grows by the same share each year. After $n$ years an amount $P$ at a rate $r$ becomes:

$$A = P \left(1 + \frac{r}{100}\right)^n$$

## How long until it doubles

Set $A = 2P$ and solve for $n$:

$$n = \frac{\ln 2}{\ln\left(1 + \frac{r}{100}\right)}$$

| Rate | Years to double |
| ---: | --------------: |
|   2% |            35.0 |
|   5% |            14.2 |
|   7% |            10.2 |

## Paying in every year

With a payment $c$ at the end of each year, the total is a sum:

$$S = \sum_{k=0}^{n-1} c\left(1 + \frac{r}{100}\right)^k$$
